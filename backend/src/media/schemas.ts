import { z } from '@hono/zod-openapi';

const uuid = z.uuid();
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
/** URLs are length-checked here; the http/https + character rules live in media/urls.ts (422 on failure). */
const url = z.string().trim().min(1).max(2048);
const tag = z.string().trim().min(1).max(20);

export const VerificationSchema = z.enum(['provided_unverified', 'page_checked', 'authorized_asset']);

export const MediaSchema = z
  .object({
    id: uuid,
    exerciseId: uuid,
    provider: z.enum(['link', 'youtube', 'bilibili', 'local']),
    sourceUrl: z.string().nullable(),
    embedUrl: z.string().nullable(),
    /** local assets only: same-origin, session-protected file URL. */
    fileUrl: z.string().nullable(),
    mediaType: z.enum(['video', 'gif', 'page']),
    /** local assets only: ok | missing (not in storage) | unavailable (storage not configured). */
    fileStatus: z.enum(['ok', 'missing', 'unavailable']).nullable(),
    title: z.string().nullable(),
    author: z.string().nullable(),
    license: z.string().nullable(),
    note: z.string().nullable(),
    verificationStatus: VerificationSchema,
    verifiedAt: z.number().int().nullable(),
    preset: z.boolean(),
    archived: z.boolean(),
    createdAt: z.number().int(),
  })
  .openapi('Media');

export const ExerciseMediaSchema = z
  .object({ exerciseId: uuid, teachingStatus: z.enum(['pending', 'available']), items: z.array(MediaSchema) })
  .openapi('ExerciseMedia');

export const AddMediaSchema = z
  .object({ id: uuid, url, title: optText(80), author: optText(60), note: optText(300) })
  .strict()
  .openapi('AddMedia');

export const MediaPatchSchema = z
  .object({
    title: optText(80),
    author: optText(60),
    note: optText(300),
    /** Only the two link states can be set by the user; authorized_asset is set by the deployer CLI only. */
    status: z.enum(['provided_unverified', 'page_checked']).optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .openapi('MediaPatch');

export const CreatorSchema = z
  .object({ id: uuid, name: z.string(), profileUrl: z.string().nullable(), note: z.string().nullable(), preset: z.boolean(), videoCount: z.number().int() })
  .openapi('Creator');

export const CreatorPatchSchema = z
  .object({ name: z.string().trim().min(1).max(40).optional(), profileUrl: url.nullable().optional(), note: optText(300) })
  .strict()
  .openapi('CreatorPatch');

export const SavedVideoSchema = z
  .object({
    id: uuid,
    creatorId: uuid.nullable(),
    url: z.string(),
    site: z.string(),
    title: z.string().nullable(),
    tags: z.array(z.string()),
    note: z.string().nullable(),
    exercises: z.array(z.object({ exerciseId: uuid, name: z.string(), available: z.boolean(), archived: z.boolean() })),
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
  })
  .openapi('SavedVideo');

export const AddVideoSchema = z
  .object({
    id: uuid,
    url,
    creatorId: uuid.nullable().optional(),
    title: optText(80),
    tags: z.array(tag).max(10).optional(),
    note: optText(500),
    exerciseIds: z.array(uuid).max(15).optional(),
  })
  .strict()
  .openapi('AddVideo');

export const VideoPatchSchema = z
  .object({
    url: url.optional(),
    creatorId: uuid.nullable().optional(),
    title: optText(80),
    tags: z.array(tag).max(10).optional(),
    note: optText(500),
    /** Replaces the linked exercises. */
    exerciseIds: z.array(uuid).max(15).optional(),
  })
  .strict()
  .openapi('VideoPatch');

export const VideoPlanSchema = z
  .object({ planId: uuid, name: z.string().trim().min(1).max(40).optional(), exerciseIds: z.array(uuid).min(1).max(15) })
  .strict()
  .openapi('VideoPlan');
