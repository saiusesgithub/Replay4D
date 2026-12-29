import { z } from "zod";
import { SemanticObjectClassSchema } from "./common";
import { InterpolationPolicySchema } from "./tracking";

export const CameraTimelineClipSchema = z.object({
  camera_id: z.string().min(1),
  label: z.string().min(1),
  start_scene_s: z.number(),
  end_scene_s: z.number(),
  proxy_url: z.string().min(1),
}).strict().refine(
  (c) => c.end_scene_s >= c.start_scene_s,
  { message: "CameraTimelineClip requires end_scene_s >= start_scene_s" }
);
export type CameraTimelineClip = z.infer<typeof CameraTimelineClipSchema>;

export const TimelineSegmentSchema = z.object({
  start_s: z.number().min(0),
  end_s: z.number().min(0),
  mode: z.enum(["observed", "bridged_occlusion"]),
  camera_ids: z.array(z.string().min(1)),
}).strict().refine(
  (s) => s.end_s >= s.start_s,
  { message: "TimelineSegment requires end_s >= start_s" }
);
export type TimelineSegment = z.infer<typeof TimelineSegmentSchema>;

export const TimelineTrackSpanSchema = z.object({
  object_id: z.string().min(1),
  display_label: z.string().min(1),
  class_name: SemanticObjectClassSchema,
  segments: z.array(TimelineSegmentSchema).min(1),
}).strict();
export type TimelineTrackSpan = z.infer<typeof TimelineTrackSpanSchema>;

export const TimelineEventMarkerSchema = z.object({
  event_id: z.string().min(1),
  start_s: z.number().min(0),
  end_s: z.number().min(0),
  title: z.string().min(1),
  severity: z.enum(["info", "notable", "caution"]),
  object_ids: z.array(z.string().min(1)),
  provenance: z.enum(["inferred", "estimated"]),
}).strict().refine(
  (m) => m.end_s >= m.start_s,
  { message: "TimelineEventMarker requires end_s >= start_s" }
);
export type TimelineEventMarker = z.infer<typeof TimelineEventMarkerSchema>;

export const PlaybackTimelineSchema = z.object({
  duration_s: z.number().positive(),
  default_fps: z.number().positive(),
  camera_clips: z.array(CameraTimelineClipSchema),
  object_spans: z.array(TimelineTrackSpanSchema),
  event_markers: z.array(TimelineEventMarkerSchema),
  interpolation_policy: InterpolationPolicySchema,
}).strict();
export type PlaybackTimeline = z.infer<typeof PlaybackTimelineSchema>;
