import io
import json
from pathlib import Path
import shutil

from PIL import Image
from playwright.sync_api import sync_playwright


def main():
    width, height, fps, columns = 512, 288, 12, 8
    workspace = Path("/workspace")
    request = json.loads((workspace / "in" / "animation.json").read_text())
    frames = max(1, round(request["duration"] * fps))
    rows = (frames + columns - 1) // columns
    atlas = Image.new("RGBA", (columns * width, rows * height))
    executable = next(
        (path for name in ("chromium", "chromium-browser", "google-chrome") if (path := shutil.which(name))),
        None,
    )
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=executable, args=["--disable-dev-shm-usage"])
        context = browser.new_context(
            viewport={"width": width, "height": height}, device_scale_factor=1, service_workers="block"
        )
        context.route("**/*", lambda route: route.abort())
        page = context.new_page()
        page.set_content((workspace / "in" / "animation.html").read_text(), wait_until="load")
        page.evaluate("document.fonts.ready")
        for frame in range(frames):
            time = frame / max(1, frames - 1) * request["duration"]
            page.evaluate("(frame) => window.renderFrame(frame)", dict(request, time=time))
            pixels = page.screenshot(omit_background=True, type="png")
            with Image.open(io.BytesIO(pixels)) as image:
                atlas.paste(image, ((frame % columns) * width, (frame // columns) * height))
        browser.close()
    atlas.save(workspace / "out" / "atlas.png", compress_level=4)


if __name__ == "__main__":
    main()
