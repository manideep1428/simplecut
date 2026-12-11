import { toast } from "sonner";
import { hasActiveVideoUpload } from "@/media/upload-store";
import type {
	TAction,
	TActionFunc,
	TActionWithArgs,
	TActionWithOptionalArgs,
	TActionArgsMap,
	TArgOfAction,
	TInvocationTrigger,
} from "./types";

const UPLOAD_LOCKED_ACTIONS: ReadonlySet<TAction> = new Set([
	"split",
	"split-left",
	"split-right",
	"delete-selected",
	"paste-copied",
	"toggle-snapping",
	"toggle-ripple-editing",
	"toggle-source-audio",
	"duplicate-selected",
	"toggle-elements-muted-selected",
	"toggle-elements-visibility-selected",
	"toggle-bookmark",
	"undo",
	"redo",
	"remove-media-asset",
	"remove-media-assets",
]);

type ActionHandler = (arg: unknown, trigger?: TInvocationTrigger) => void;
const boundActions: Partial<Record<TAction, ActionHandler[]>> = {};

// eslint-disable-next-line simple-cut/prefer-object-params -- action registries read best as (action, handler).
export function bindAction<A extends TAction>(
	action: A,
	handler: TActionFunc<A>,
) {
	const handlers = boundActions[action];
	const typedHandler = handler as ActionHandler;
	if (handlers) {
		handlers.push(typedHandler);
	} else {
		boundActions[action] = [typedHandler];
	}
}

// eslint-disable-next-line simple-cut/prefer-object-params -- action registries read best as (action, handler).
export function unbindAction<A extends TAction>(
	action: A,
	handler: TActionFunc<A>,
) {
	const handlers = boundActions[action];
	if (!handlers) return;

	const typedHandler = handler as ActionHandler;
	boundActions[action] = handlers.filter((h) => h !== typedHandler);

	if (boundActions[action]?.length === 0) {
		delete boundActions[action];
	}
}

type InvokeActionFunc = {
	(
		action: TActionWithOptionalArgs,
		args?: undefined,
		trigger?: TInvocationTrigger,
	): void;
	<A extends TActionWithArgs>(
		action: A,
		args: TActionArgsMap[A],
		trigger?: TInvocationTrigger,
	): void;
};

// eslint-disable-next-line simple-cut/prefer-object-params -- dispatchers conventionally separate action, payload, and trigger.
export const invokeAction: InvokeActionFunc = <A extends TAction>(
	action: A,
	args?: TArgOfAction<A>,
	trigger?: TInvocationTrigger,
) => {
	if (UPLOAD_LOCKED_ACTIONS.has(action) && hasActiveVideoUpload()) {
		toast.info("Editing unlocks once the video upload finishes.");
		return;
	}
	boundActions[action]?.forEach((handler) => {
		handler(args, trigger);
	});
};
