"use client";

import { useCallback } from "react";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { Section, SectionContent, SectionFields } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import type { ParamValue, ParamValues } from "@/params";
import {
	getBuiltInElementParams,
	getElementParams,
	readElementParamValue,
	writeElementParamValue,
	type ElementParamDefinition,
} from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";
import {
	aggregateParamValue,
	buildBatchParamUpdates,
	type ElementTarget,
} from "../multi-selection";

export function ElementParamsTab({
	element,
	trackId,
	targets,
	paramKeys,
	sectionKey,
}: {
	element: TimelineElement;
	trackId: string;
	targets?: ElementTarget[];
	paramKeys?: readonly string[];
	sectionKey: string;
}) {
	const resolvedTargets = targets && targets.length > 0 ? targets : [{ trackId, element }];
	const isMulti = resolvedTargets.length > 1;

	if (!isMulti) {
		return (
			<SingleElementParamsTab
				element={resolvedTargets[0]!.element}
				trackId={resolvedTargets[0]!.trackId}
				paramKeys={paramKeys}
				sectionKey={sectionKey}
			/>
		);
	}

	return (
		<MultiElementParamsTab
			targets={resolvedTargets}
			paramKeys={paramKeys}
			sectionKey={sectionKey}
		/>
	);
}

function SingleElementParamsTab({
	element,
	trackId,
	paramKeys,
	sectionKey,
}: {
	element: TimelineElement;
	trackId: string;
	paramKeys?: readonly string[];
	sectionKey: string;
}) {
	const { localTime, isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
	});
	const params = getElementParams({ element }).filter(
		(param) => !paramKeys || paramKeys.includes(param.key),
	);
	const baseValues = buildValues({ element, params });

	return (
		<Section sectionKey={`${element.id}:${sectionKey}`}>
			<SectionContent className="pt-4">
				<SectionFields>
					{params
						.filter((param) => isVisible({ param, values: baseValues }))
						.map((param) => (
							<ElementParamField
								key={param.key}
								element={element}
								trackId={trackId}
								param={param}
								baseValue={baseValues[param.key] ?? param.default}
								localTime={localTime}
								isPlayheadWithinElementRange={isPlayheadWithinElementRange}
							/>
						))}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function MultiElementParamsTab({
	targets,
	paramKeys,
	sectionKey,
}: {
	targets: ElementTarget[];
	paramKeys?: readonly string[];
	sectionKey: string;
}) {
	const editor = useEditor();
	const primaryElement = targets[0]!.element;

	// Build shared parameter definitions present in at least one target, preserving registry order.
	const allCandidateParams = getBuiltInElementParams({ type: primaryElement.type }).length > 0
		? Array.from(
				new Map(
					targets.flatMap(({ element }) =>
						getElementParams({ element }).map((param) => [param.key, param] as const),
					),
				).values(),
			)
		: [];

	const orderedParams = paramKeys
		? paramKeys
				.map((key) => allCandidateParams.find((p) => p.key === key))
				.filter((p): p is ElementParamDefinition => Boolean(p))
		: allCandidateParams;

	const aggregated = orderedParams.map((param) => {
		const eligibleTargets = targets.filter(({ element }) =>
			getElementParams({ element }).some((candidate) => candidate.key === param.key),
		);
		const summary = aggregateParamValue({ targets: eligibleTargets, param });
		return { param, eligibleTargets, ...summary };
	});

	const visibleValues: ParamValues = {};
	for (const entry of aggregated) {
		visibleValues[entry.param.key] = entry.value;
	}

	const handleBatchPreview = useCallback(
		({
			param,
			eligibleTargets,
			anchorValue,
			isMixed,
			nextValue,
		}: {
			param: ElementParamDefinition;
			eligibleTargets: ElementTarget[];
			anchorValue: ParamValue;
			isMixed: boolean;
			nextValue: ParamValue;
		}) => {
			const updates = buildBatchParamUpdates({
				targets: eligibleTargets,
				param,
				nextValue,
				anchorValue,
				isMixed,
			});
			editor.timeline.previewElements({ updates });
		},
		[editor],
	);

	const handleBatchCommit = useCallback(() => {
		editor.timeline.commitPreview();
	}, [editor]);

	return (
		<Section sectionKey={`multi:${sectionKey}`}>
			<SectionContent className="pt-4">
				<SectionFields>
					{aggregated
						.filter(({ param, eligibleTargets }) =>
							eligibleTargets.length > 0 && isVisible({ param, values: visibleValues }),
						)
						.map(({ param, eligibleTargets, value, isMixed }) => (
							<PropertyParamField
								key={param.key}
								param={param}
								value={value}
								isMixed={isMixed}
								onPreview={(nextValue) =>
									handleBatchPreview({
										param,
										eligibleTargets,
										anchorValue: value,
										isMixed,
										nextValue,
									})
								}
								onCommit={handleBatchCommit}
							/>
						))}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

function ElementParamField({
	element,
	trackId,
	param,
	baseValue,
	localTime,
	isPlayheadWithinElementRange,
}: {
	element: TimelineElement;
	trackId: string;
	param: ElementParamDefinition;
	baseValue: ParamValue;
	localTime: MediaTime;
	isPlayheadWithinElementRange: boolean;
}) {
	const resolvedValue = resolveAnimationPathValueAtTime({
		animations: element.animations,
		propertyPath: param.key,
		localTime,
		fallbackValue: baseValue,
	});
	const animatedParam = useKeyframedParamProperty({
		param,
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath: param.key,
		localTime,
		isPlayheadWithinElementRange,
		resolvedValue,
		buildBaseUpdates: ({ value }) =>
			writeElementParamValue({ element, param, value }),
	});

	return (
		<PropertyParamField
			param={param}
			value={resolvedValue}
			onPreview={animatedParam.onPreview}
			onCommit={animatedParam.onCommit}
			keyframe={
				param.keyframable === false
					? undefined
					: {
							isActive: animatedParam.isKeyframedAtTime,
							isDisabled: !isPlayheadWithinElementRange,
							onToggle: animatedParam.toggleKeyframe,
						}
			}
		/>
	);
}

function buildValues({
	element,
	params,
}: {
	element: TimelineElement;
	params: readonly ElementParamDefinition[];
}): ParamValues {
	const values: ParamValues = {};
	for (const param of params) {
		const value = readElementParamValue({ element, param });
		if (value !== null) {
			values[param.key] = value;
		}
	}
	return values;
}

function isVisible({
	param,
	values,
}: {
	param: ElementParamDefinition;
	values: ParamValues;
}): boolean {
	return (param.dependencies ?? []).every((dependency) =>
		areParamValuesEqual({
			left: values[dependency.param],
			right: dependency.equals,
		}),
	);
}

function areParamValuesEqual({
	left,
	right,
}: {
	left: ParamValue | undefined;
	right: ParamValue;
}): boolean {
	return left === right;
}
