import { Prisma } from '@prisma/client'
import { badRequest } from '../lib/errors.js'
import { stringArray } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'

export type TagCatalogKind = 'room' | 'discover' | 'video'

export interface TagCatalogCategory {
  id: string
  label: string
  topics: string[]
}

export interface TagCatalog {
  categories: TagCatalogCategory[]
}

export const tagCatalogSettingKeys: Record<TagCatalogKind, string> = {
  room: 'room_topic_catalog',
  discover: 'discover_tag_catalog',
  video: 'video_tag_catalog',
}

export const roomTopicCatalogSettingKey = tagCatalogSettingKeys.room

const resourceLabels: Record<TagCatalogKind, string> = {
  room: '语聊',
  discover: '动态',
  video: '视频',
}

export function emptyTagCatalog(): TagCatalog {
  return { categories: [] }
}

export function defaultRoomTopicCatalog(): TagCatalog {
  return emptyTagCatalog()
}

export function normalizeTagCatalog(value: unknown): TagCatalog {
  if (!value || typeof value !== 'object' || Array.isArray(value)) badRequest('标签目录格式不正确')
  const categories = (value as { categories?: unknown }).categories
  if (!Array.isArray(categories) || categories.length > 50) badRequest('标签分类格式不正确，最多 50 个分类')

  const categoryIds = new Set<string>()
  const topicNamesSet = new Set<string>()
  const normalized = categories.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) badRequest('标签分类格式不正确')
    const source = item as { id?: unknown; label?: unknown; topics?: unknown }
    const id = typeof source.id === 'string' ? source.id.trim() : ''
    const label = typeof source.label === 'string' ? source.label.trim() : ''
    if (!id || id.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(id) || categoryIds.has(id))
      badRequest('标签分类 ID 不正确或重复')
    if (!label || label.length > 64) badRequest('标签分类名称不能为空且不能超过 64 个字符')
    if (!Array.isArray(source.topics) || source.topics.length > 100) badRequest('单个分类最多包含 100 个标签')
    categoryIds.add(id)

    const topics = source.topics.map((topic) => {
      const name = typeof topic === 'string' ? topic.trim() : ''
      if (!name || name.length > 64 || name.includes(','))
        badRequest('标签不能为空、不能包含逗号且不能超过 64 个字符')
      if (topicNamesSet.has(name)) badRequest(`标签“${name}”重复`)
      topicNamesSet.add(name)
      return name
    })
    return { id, label, topics }
  })
  return { categories: normalized }
}

export const normalizeRoomTopicCatalog = normalizeTagCatalog

export function tagCatalogFromValue(value: unknown): TagCatalog {
  if (value === undefined || value === null) return emptyTagCatalog()
  return normalizeTagCatalog(value)
}

export const roomTopicCatalogFromValue = tagCatalogFromValue

export function topicNames(catalog: TagCatalog): Set<string> {
  return new Set(catalog.categories.flatMap((category) => category.topics))
}

export function jsonStringTags(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : []
}

export async function loadTagCatalog(appId: string, kind: TagCatalogKind): Promise<TagCatalog> {
  const setting = await prisma.appSetting.findUnique({
    where: { appId_key: { appId, key: tagCatalogSettingKeys[kind] } },
  })
  return tagCatalogFromValue(setting?.value)
}

export async function usedTagsForKind(appId: string, kind: TagCatalogKind): Promise<string[]> {
  const rows =
    kind === 'room'
      ? await prisma.room.findMany({ where: { appId, deletedAt: null }, select: { tags: true } })
      : kind === 'discover'
        ? await prisma.discoverItem.findMany({
            where: { appId, deletedAt: null, kind: { notIn: ['activity', 'event', 'geo_place'] } },
            select: { tags: true },
          })
        : await prisma.content.findMany({
            where: { appId, deletedAt: null, kind: 'video' },
            select: { tags: true },
          })
  return [...new Set(rows.flatMap((row) => jsonStringTags(row.tags)))]
}

export async function saveTagCatalog(
  appId: string,
  kind: TagCatalogKind,
  body: unknown,
): Promise<TagCatalog> {
  const catalog = normalizeTagCatalog(body)
  const availableTopics = topicNames(catalog)
  const missingTopics = (await usedTagsForKind(appId, kind)).filter((tag) => !availableTopics.has(tag))
  if (missingTopics.length)
    badRequest(`以下标签正在被${resourceLabels[kind]}使用，不能删除：${missingTopics.join('、')}`)

  await prisma.appSetting.upsert({
    where: { appId_key: { appId, key: tagCatalogSettingKeys[kind] } },
    create: { appId, key: tagCatalogSettingKeys[kind], value: catalog as unknown as Prisma.InputJsonValue },
    update: { value: catalog as unknown as Prisma.InputJsonValue },
  })
  return catalog
}

export async function validateCatalogTags(
  appId: string,
  kind: TagCatalogKind,
  value: unknown,
): Promise<string[]> {
  const tags = [
    ...new Set(
      stringArray(value)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ]
  if (tags.length > 20 || tags.some((tag) => tag.length > 64 || tag.includes(','))) {
    badRequest(`${resourceLabels[kind]}标签最多 20 个，单个标签不能包含逗号且不能超过 64 个字符`)
  }
  const allowed = topicNames(await loadTagCatalog(appId, kind))
  const invalid = tags.filter((tag) => !allowed.has(tag))
  if (invalid.length) badRequest(`包含未配置的${resourceLabels[kind]}标签：${invalid.join('、')}`)
  return tags
}

export async function validateRoomTags(appId: string, value: unknown): Promise<string[]> {
  return validateCatalogTags(appId, 'room', value)
}
