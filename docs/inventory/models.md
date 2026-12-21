# V1 Prisma 模型 · 81

主责 | 模型 | 物理表 | 标量字段（不含关系对象） | schema.prisma 行
--- | --- | --- | --- | ---
admin | Admin | admins | id, email, passwordHash, displayName, role, status, lastLoginAt, createdAt, updatedAt | 158
admin | AdminAppMembership | admin_app_memberships | id, adminId, appId, role, createdAt | 172
admin | AdminAppNavigation | admin_app_navigation | appId, menus, legacy, updatedBy, createdAt, updatedAt | 10
admin | AdminAuditLog | admin_audit_logs | id, adminId, appId, action, targetType, targetId, summary, ip, createdAt | 186
admin | SeedRun | seed_runs | id, appId, version, status, counts, missingMedia, createdAt | 1161
bottles | DriftBottle | drift_bottles | conversationId, id, appId, userId, requestId, body, pickerId, pickedAt, ownerReadAt, pickerReadAt, status, createdAt | 1385
bottles | DriftBottleCatch | drift_bottle_catches | id, appId, userId, bottleId, requestId, createdAt | 1440
bottles | DriftBottleReply | drift_bottle_replies | id, appId, userId, bottleId, requestId, type, body, mediaId, mediaUrl, duration, language, createdAt | 1408
bottles | DriftBottleUsage | drift_bottle_usage | id, appId, userId, day, thrown, picked | 1428
calls | VideoCall | video_calls | id, appId, requestId, callerId, calleeId, callerSession, calleeSession, status, createdAt, acceptedAt, endedAt, callerSeenAt, calleeSeenAt | 1463
calls | VideoPresence | video_presence | userId, sessionId, seenAt | 1454
content | Comment | comments | id, appId, externalId, contentId, discoverItemId, authorId, parentId, body, likeCount, attributes, deletedAt, createdAt, updatedAt | 675
content | Content | contents | id, appId, externalId, authorId, kind, title, summary, body, bodyJson, coverUrl, locationName, visibility, status, isPaid, price, currency, tags, likeCount, commentCount, viewCount, bookmarkCount, voteCount, contentType, schemaVersion, attributes, publishedAt, deletedAt, createdAt, updatedAt | 611
content | ContentBookmark | content_bookmarks | id, appId, contentId, userId, createdAt | 721
content | ContentMedia | content_media | id, appId, contentId, mediaId, role, sortOrder, createdAt | 657
content | ContentReaction | content_reactions | id, appId, contentId, userId, type, attributes, createdAt | 703
content | ContentUnlock | content_unlocks | id, appId, contentId, userId, amount, createdAt | 737
direct | Conversation | conversations | id, appId, externalId, type, title, lastMessageAt, attributes, deletedAt, createdAt, updatedAt | 978
direct | ConversationMember | conversation_members | id, appId, conversationId, userId, lastReadAt, joinedAt | 1002
direct | ConversationState | conversation_states | id, appId, conversationId, userId, hiddenAt, clearedAt, clearedMessageId, updatedAt | 1348
direct | DirectGiftDelivery | direct_gift_deliveries | id, appId, orderId, conversationId, recipientId, messageId, createdAt | 1366
direct | DirectMessage | direct_messages | id, appId, externalId, conversationId, senderId, body, sentAt, attributes, deletedAt | 1019
events | Notification | notifications | id, appId, userId, type, title, body, targetType, targetId, data, readAt, createdAt | 395
events | PushConfig | push_configs | appId, enabled, transport, bundleId, teamId, keyId, secret, sandbox, production, events, revision, updatedAt | 1706
events | PushDevice | push_devices | id, appId, userId, sessionId, installation, tokenHash, token, environment, transport, bundleId, permission, enabled, binding, registeredAt | 1723
events | PushJob | push_jobs | id, appId, userId, deviceId, binding, revision, transport, environment, eventType, event, dedupe, status, attempts, dueAt, lease, reason, apnsId, createdAt, updatedAt | 1759
events | PushPreference | push_preferences | appId, userId, enabled, preview, events, muted | 1746
feeds | DiscoverFavorite | discover_favorites | id, appId, discoverItemId, userId, createdAt | 562
feeds | DiscoverItem | discover_items | id, appId, externalId, ownerId, kind, section, title, subtitle, description, coverUrl, locationName, locationAddress, latitude, longitude, startAt, endAt, scheduleLabel, rating, reviewCount, likeCount, favoriteCount, commentCount, isPaid, price, currency, tags, sortOrder, status, schemaVersion, attributes, publishedAt, deletedAt, createdAt, updatedAt | 490
feeds | DiscoverLike | discover_likes | id, appId, discoverItemId, userId, createdAt | 578
feeds | DiscoverMedia | discover_media | id, appId, discoverItemId, mediaId, role, sortOrder, createdAt | 544
feeds | DiscoverParticipant | discover_participants | id, appId, discoverItemId, userId, status, createdAt | 594
games | Leaderboard | leaderboards | id, appId, key, name, source, currency, sortOrder, active, createdAt, updatedAt | 1266
games | PoolMatch | pool_matches | id, appId, requestId, roomId, reporterId, hostId, challengerId, mode, winnerId, points, createdAt, settledAt | 1285
groups | ChatGroup | chat_groups | id, appId, name, color, avatarId, status, lastSeq, createdAt, updatedAt | 1606
groups | ChatGroupMember | chat_group_members | id, groupId, userId, joinedSeq, readSeq, joinedAt | 1625
groups | ChatGroupMessage | chat_group_messages | id, groupId, senderId, seq, externalId, digest, kind, text, mediaId, targetId, createdAt | 1640
identity | SignupConfig | signup_configs | appId, enabled, phonePassword, apple, source, birthday, gender, notifications, minInterests, placeCount | 1661
identity | SignupProfile | signup_profiles | userId, appId, source, draft, completedAt, updatedAt | 1692
identity | SignupTag | signup_tags | appId, kind, code, name, icon, sortOrder, enabled | 1677
identity | User | users | gameScores, id, appId, externalId, email, phoneNumber, passwordHash, displayName, avatarUrl, birthDate, gender, bio, status, locale, inviteCode, sortOrder, attributes, deletedAt, createdAt, updatedAt | 204
identity | UserAuthIdentity | user_auth_identities | id, appId, userId, provider, providerSubject, email, isPrivateEmail, lastLoginAt, createdAt, updatedAt | 342
identity | UserLoginLog | user_login_logs | id, appId, userId, method, ip, deviceId, userAgent, createdAt | 324
identity | UserSession | user_sessions | id, appId, userId, refreshTokenHash, expiresAt, revokedAt, userAgent, ip, createdAt | 306
media | MediaFile | media_files | id, appId, uploaderId, category, originalName, storagePath, publicUrl, mimeType, size, sha256, width, height, durationMs, status, attributes, deletedAt, createdAt | 456
moderation | Feedback | feedback | id, appId, userId, content, contact, status, createdAt, updatedAt | 439
moderation | Report | reports | id, appId, reporterId, targetType, targetId, reason, detail, status, handledBy, handledAt, adminNote, deletedAt, createdAt, updatedAt | 415
places | PlaceList | place_lists | id, appId, ownerId, title, description, visibility, status, coverId, createdAt, updatedAt | 1523
places | PlaceListItem | place_list_items | listId, placeId, position | 1547
places | PlaceListMember | place_list_members | listId, userId, accepted | 1558
places | PlaceNote | place_notes | listId, contentId, appId, placeId, visitStatus, rating | 1507
places | UserPlace | user_places | listId, appId, userId, placeId, saved, visited, rating, isPublic, updatedAt | 1486
platform | App | apps | id, appid, name, status, defaultLocale, createdAt, updatedAt | 22
platform | AppApiKey | app_api_keys | id, appId, name, keyHash, status, lastUsedAt, expiresAt, createdAt | 109
platform | AppSetting | app_settings | id, appId, key, value, createdAt, updatedAt | 126
platform | ResourceSchema | resource_schemas | id, appId, resourceGroup, kind, version, schema, active, createdAt, updatedAt | 140
records | Budget | budgets | id, appId, userId, name, amount, currency, startAt, endAt, attributes, deletedAt, createdAt, updatedAt | 778
records | Expense | expenses | id, appId, userId, budgetId, category, amount, currency, convertedAmount, convertedCurrency, exchangeRate, locationName, note, receiptMediaId, occurredAt, attributes, deletedAt, createdAt, updatedAt | 801
records | UserRecord | user_records | id, appId, externalId, userId, recordType, title, summary, visibility, occurredAt, schemaVersion, payload, deletedAt, createdAt, updatedAt | 754
rooms | Room | rooms | id, appId, externalId, hostId, activeHostKey, discoverItemId, name, topic, tags, description, coverUrl, audioMediaId, audioUrl, isPaid, price, currency, scheduledAt, sortOrder, status, settings, endedAt, deletedAt, createdAt, updatedAt | 830
rooms | RoomAccessPass | room_access_passes | id, appId, roomId, userId, source, amountPaid, currency, createdAt | 939
rooms | RoomInvitation | room_invitations | id, appId, roomId, inviterId, inviteeId, status, createdAt, acceptedAt, expiresAt | 898
rooms | RoomMember | room_members | id, appId, roomId, userId, activeUserKey, role, muted, handRaisedAt, joinedAt, leftAt | 876
rooms | RoomMessage | room_messages | id, appId, externalId, roomId, senderId, body, sentAt, attributes, deletedAt | 958
rooms | RoomReservation | room_reservations | id, appId, roomId, userId, status, reservedAt, cancelledAt, updatedAt | 919
shop | CatalogProduct | catalog_products | id, appId, code, type, name, imageUrl, price, currency, durationSeconds, active, sortOrder, attributes, deletedAt, createdAt, updatedAt | 1177
shop | InventoryItem | inventory_items | attributes, id, appId, userId, productId, orderId, type, name, imageUrl, acquiredAt, expiresAt | 1226
shop | ShopOrder | shop_orders | id, appId, userId, productId, requestId, productName, productType, imageUrl, amount, currency, durationSeconds, createdAt | 1202
shop | UserEquipment | user_equipment | id, appId, userId, slot, inventoryItemId, updatedAt | 1250
social | ConnectionRequest | connection_requests | id, appId, senderId, recipientId, status, pendingKey, message, createdAt, updatedAt | 1328
social | UserBlock | user_blocks | id, appId, blockerId, blockedId, createdAt | 379
social | UserFollow | user_follows | id, appId, followerId, followingId, createdAt | 363
social | UserInteraction | user_interactions | id, appId, ownerId, targetId, kind, createdAt | 1311
wallet | BusinessFee | business_fees | appId, businessType, name, description, enabled, price, freeLimit, period, updatedAt | 1569
wallet | BusinessUsage | business_usages | id, appId, userId, businessType, requestId, successKey, digest, resultId, transactionId, outcome, price, createdAt | 1585
wallet | DailyRewardClaim | daily_reward_claims | id, appId, userId, rewardDate, rewardAmount, currency, streak, createdAt | 1078
wallet | PurchaseTransaction | purchase_transactions | id, appId, userId, transactionId, productId, status, receipt, amountGranted, metadata, createdAt | 1141
wallet | StoreProduct | store_products | id, appId, productId, name, price, priceCurrency, grantAmount, grantCurrency, sortOrder, active, attributes, deletedAt, createdAt, updatedAt | 1118
wallet | UserReferral | user_referrals | id, appId, inviterId, inviteeId, inviteCode, status, reward, currency, rewardedAt, createdAt | 1096
wallet | Wallet | wallets | id, appId, userId, currency, balance, createdAt, updatedAt | 1040
wallet | WalletTransaction | wallet_transactions | id, appId, userId, type, amount, balanceAfter, currency, referenceType, referenceId, note, metadata, createdAt | 1056
