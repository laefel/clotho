import { z } from 'zod';

const shortText = (max: number) =>
  z
    .string()
    .default('')
    .transform((s) => s.trim().slice(0, max));

export const TrackPickSchema = z.object({
  artist: z.string().trim().min(1),
  title: z.string().trim().min(1),
  why: shortText(160),
  direction: z
    .string()
    .optional()
    .transform((s) => s?.trim().slice(0, 40) || undefined),
});
export type TrackPick = z.infer<typeof TrackPickSchema>;

export const BranchIdeaSchema = z.object({
  name: z.string().trim().min(1).transform((s) => s.slice(0, 60)),
  kind: z
    .string()
    .default('Sub-genre')
    .transform((s) => s.trim().slice(0, 30) || 'Sub-genre'),
  description: shortText(300),
  why: shortText(300),
  basedOn: z.array(z.string()).default([]),
});
export type BranchIdea = z.infer<typeof BranchIdeaSchema>;

export const SeedResponseSchema = z.object({
  name: z.string().trim().min(1).transform((s) => s.slice(0, 40)),
  description: shortText(300),
  tracks: z.array(TrackPickSchema).min(1),
});

export const RoundResponseSchema = z.object({
  summary: shortText(300),
  tracks: z.array(TrackPickSchema).min(1),
  branches: z.array(BranchIdeaSchema).default([]),
});

export const GrowResponseSchema = z.object({
  branches: z.array(BranchIdeaSchema).default([]),
});

export const ReplacementResponseSchema = z.object({
  tracks: z.array(TrackPickSchema).min(1),
});
