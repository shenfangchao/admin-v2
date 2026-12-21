import {initStorage} from '../src/oss.js'
import {bind} from '../src/business/lib/prisma.js'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { settings } from '../src/config.js'
import { digest, token } from '../src/auth.js'
import { upload } from '../src/media.js'
import { placeInput } from '../src/business/routes/places.js'

const cfg = settings()
if (cfg.dbName !== 'admin_v2_dev' || cfg.host !== '127.0.0.1') throw Error('仅允许本地开发库')
const appId = 'b5eda163-32d8-4e59-9457-b488829bcec0'
const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
bind(db)
initStorage()
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000)
const names = ['Luna', 'Alex', 'Mia', 'Noah', 'Sophie', 'Oliver']
const titles = ['河畔咖啡馆', '老街披萨店', '梧桐书屋', '花园西餐厅', '露台茶室', '街角烘焙坊']
const sampleImage = (kind: 'avatar' | 'place', index: number) =>
  readFile(new URL(`./fixtures/seed/${kind}-${index + 1}.png`, import.meta.url))
const marker = { appId, kind: 'demo_seed', oldId: 'test-v1' }
try {
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM App WHERE id=${appId} FOR UPDATE`
      const app = await tx.app.findFirstOrThrow({
        where: { id: appId, name: 'test', publicId: '12345678', active: true },
      })
      if (app.name !== 'test') throw Error('名称已变更')
      if (await tx.migrationRecord.findFirst({ where: marker })) {
        console.log('示例已存在，未写入')
        return
      }
      if ((await tx.user.count({ where: { appId } })) || (await tx.discoverItem.count({ where: { appId } })))
        throw Error('应用已有用户或地点，请勿覆盖')
      // 只导入本地示例。身份无有效密码，会话已撤销，设备及推送均停用。
      const users: string[] = [],
        sessions: string[] = [],
        places: string[] = [],
        lists: string[] = [],
        images: string[] = [],
        faces: string[] = []
      for (const [i, name] of names.entries()) {
        const city = i % 2 ? '杭州' : '上海'
        const user = await tx.user.create({
          data: {
            appId,
            displayName: name,
            externalId: 'demo-' + i,
            locale: 'zh-CN',
            bio: '喜欢城市漫步和探店 · 示例用户',
            attributes: { city },
            gameScores: { runner: 160 - i * 14 },
            createdAt: ago(1800 - i * 35),
          },
        })
        const userId = user.id
        users.push(userId)
        const face = await upload(tx, appId, userId, await sampleImage('avatar', i), 'image', 'avatar')
        faces.push(face.id)
        await tx.user.update({
          where: { id: userId },
          data: { avatarId: face.id, avatarUrl: face.publicUrl },
        })
        const file = await upload(tx, appId, null, await sampleImage('place', i), 'image')
        images.push(file.id)
        const subject = name.toLowerCase() + '@demo.invalid'
        await tx.identity.create({ data: { appId, userId, provider: 'email', subject } })
        const session = await tx.userSession.create({
          data: {
            appId,
            userId,
            deviceId: 'demo-' + i,
            accessHash: digest(token()),
            refreshHash: digest(token()),
            accessUntil: ago(80),
            expiresAt: ago(70),
            revokedAt: ago(90),
          },
        })
        sessions.push(session.id)
        await tx.loginLog.create({ data: { appId, userId, provider: 'email', createdAt: ago(120 + i) } })
        await tx.signupProfile.create({
          data: { appId, userId, revision: 1, draft: {}, completedAt: ago(300) },
        })
        await tx.acceptance.create({ data: { appId, userId, locale: app.locale, revision: 1 } })
        const fields = placeInput({
          name: titles[i],
          city,
          category: ['咖啡', '美食', '书店', '餐厅', '茶室', '面包'][i],
          address: '示例街道 ' + (i + 1) + ' 号',
          lat: i % 2 ? 30.27 + i / 100 : 31.22 + i / 100,
          lng: i % 2 ? 120.15 : 121.47,
          status: 'published',
          rating: 4 + i / 10,
          starter: i < 3,
          interestIds: ['walk'],
          sortOrder: i,
        })
        const place = await tx.discoverItem.create({
          data: {
            ...fields,
            appId,
            kind: 'geo_place',
            coverUrl: file.publicUrl,
            publishedAt: ago(500),
            discoverMediaByDiscoverItemId: { create: { appId, mediaId: file.id } },
          },
        })
        places.push(place.id)
      }
      const [a, b, c, d] = users
      await tx.challenge.create({
        data: { appId, subject: 'expired@demo.invalid', hash: digest(token()), expiresAt: ago(200) },
      })
      await tx.signupConfig.create({
        data: {
          appId,
          revision: 1,
          registration: true,
          email: true,
          steps: [],
          minInterests: 0,
          tags: ['walk', 'coffee', 'books'],
        },
      })
      await tx.legalDocument.create({
        data: {
          appId,
          locale: app.locale,
          revision: 1,
          userAgreement: '仅供本地演示的协议样例',
          privacyPolicy: '仅供本地演示的隐私政策样例',
        },
      })
      for (const [i, userId] of users.entries()) {
        const friend = users[(i + 1) % 6],
          placeId = places[i]
        await tx.userFollow.create({ data: { appId, followerId: userId, followingId: friend } })
        const list = await tx.placeList.create({
          data: {
            appId,
            ownerId: userId,
            title: ['周末慢游', '和朋友吃饭', '独立书店地图', '晚餐计划', '下午茶路线', '早餐清单'][i],
            description: '本地示例 · ' + titles[i],
            visibility: i === 3 ? 'private' : 'public',
            status: i === 4 ? 'hidden' : 'published',
            coverId: images[i],
            items: {
              create: [
                { placeId, position: 0 },
                { placeId: places[(i + 1) % 6], position: 1 },
              ],
            },
            members: { create: { userId: friend, accepted: i % 2 === 0 } },
          },
        })
        lists.push(list.id)
        const visited = i % 3 !== 1
        await tx.userPlace.create({
          data: {
            appId,
            userId,
            placeId,
            saved: true,
            visited,
            rating: visited ? 'Liked' : null,
            isPublic: i !== 3,
            listId: list.id,
          },
        })
        const note = await tx.content.create({
          data: {
            appId,
            authorId: userId,
            kind: 'geo_note',
            body: [
              '窗边的位置适合读书，下午三点阳光刚好。',
              '下周来试试招牌披萨。',
              '二楼有一整面旅行书架。',
              '露台晚风很舒服，建议提前订位。',
              '先收藏，下次带朋友来。',
              '清晨出炉的可颂很香。',
            ][i],
            visibility: 'place',
            status: i === 5 ? 'hidden' : 'published',
            publishedAt: ago(115 + i),
            tags: [],
            attributes: {},
            commentCount: 1,
            likeCount: 1,
            placeNote: {
              create: {
                appId,
                listId: list.id,
                placeId,
                visitStatus: visited ? 'Visited' : 'Want to try',
                rating: visited ? 'Liked' : null,
              },
            },
            contentMediaByContentId: { create: { appId, mediaId: images[i] } },
          },
        })
        await tx.comment.create({
          data: { appId, authorId: friend, contentId: note.id, body: '周末一起去吧！', attributes: {} },
        })
        await tx.contentReaction.create({
          data: { appId, contentId: note.id, userId: friend, type: 'like', attributes: {} },
        })
        const feed = await tx.discoverItem.create({
          data: {
            appId,
            ownerId: userId,
            kind: 'post',
            title: titles[i] + ' · 随手记',
            description: '收藏一处值得再来的地方，分享今天的城市散步路线。',
            section: '城市漫步',
            tags: ['探店'],
            attributes: {},
            publishedAt: ago(90 + i),
            status: i === 4 ? 'draft' : 'published',
            coverUrl: '/api/v2/media/' + images[i] + '/content',
            likeCount: 1,
            commentCount: 1,
            favoriteCount: 1,
            discoverMediaByDiscoverItemId: {
              create: [
                { appId, mediaId: images[i], sortOrder: 0 },
                { appId, mediaId: images[(i + 1) % 6], sortOrder: 1 },
              ],
            },
          },
        })
        await tx.discoverLike.create({ data: { appId, userId: friend, discoverItemId: feed.id } })
        await tx.discoverFavorite.create({ data: { appId, userId: friend, discoverItemId: feed.id } })
        await tx.comment.create({
          data: {
            appId,
            authorId: friend,
            discoverItemId: feed.id,
            body: '照片真好看，已收藏。',
            attributes: {},
          },
        })
        await tx.notification.create({
          data: {
            appId,
            userId,
            type: 'system',
            title: '欢迎来到 test',
            body: '这里是本地演示通知',
            data: {},
            readAt: i % 2 ? null : ago(1),
          },
        })
        await tx.pushPreference.create({ data: { appId, userId, enabled: false, events: [], muted: [] } })
      }
      await tx.userFollow.create({ data: { appId, followerId: b, followingId: a } })
      await tx.userBlock.create({ data: { appId, blockerId: a, blockedId: d } })
      await tx.userInteraction.create({ data: { appId, ownerId: a, targetId: b, kind: 'visit' } })
      await tx.connectionRequest.create({
        data: {
          appId,
          senderId: c,
          recipientId: a,
          pendingKey: [a, c].sort().join(':'),
          message: '一起探店吗？',
        },
      })
      await tx.ticket.createMany({
        data: [
          {
            appId,
            reporterId: a,
            kind: 'feedback',
            reason: '建议增加路线收藏',
            detail: '希望可以按城市筛选清单。',
          },
          {
            appId,
            reporterId: b,
            kind: 'report',
            reason: '重复内容',
            detail: '示例工单，已检查',
            status: 'resolved',
            result: '已核实',
          },
        ],
      })
      await tx.appSetting.create({
        data: {
          appId,
          key: 'place_reset',
          value: {
            enabled: false,
            visited: places.slice(0, 2),
            lists: [{ title: '城市漫步', placeIds: places.slice(0, 3) }],
          },
        },
      })
      const event = await tx.discoverItem.create({
        data: {
          appId,
          ownerId: a,
          title: '周末街区摄影小聚',
          kind: 'activity',
          startAt: ago(-1440),
          endAt: ago(-1560),
          tags: [],
          attributes: {},
          publishedAt: ago(90),
          discoverMediaByDiscoverItemId: { create: { appId, mediaId: images[3] } },
        },
      })
      await tx.discoverParticipant.create({ data: { appId, discoverItemId: event.id, userId: b } })
      const post = await tx.content.create({
        data: {
          appId,
          authorId: b,
          kind: 'post',
          title: '一日咖啡地图',
          body: '从街角到河畔，三家店的散步路线。',
          tags: [],
          attributes: {},
          publishedAt: ago(80),
          bookmarkCount: 1,
          contentMediaByContentId: { create: { appId, mediaId: images[1] } },
        },
      })
      await tx.contentBookmark.create({ data: { appId, userId: a, contentId: post.id } })
      await tx.contentUnlock.create({ data: { appId, userId: a, contentId: post.id, amount: 0 } })
      await tx.resourceSchema.create({
        data: { appId, kind: 'journal', resourceGroup: 'record', schema: { type: 'object' } },
      })
      await tx.userRecord.create({
        data: {
          appId,
          userId: a,
          recordType: 'journal',
          title: '周末旅行手记',
          payload: { text: '今天走了六公里' },
        },
      })
      const budget = await tx.budget.create({
        data: { appId, userId: a, name: '旅行预算', amount: 600, currency: 'CNY', attributes: {} },
      })
      await tx.expense.create({
        data: {
          appId,
          userId: a,
          budgetId: budget.id,
          category: '餐饮',
          amount: 38,
          currency: 'CNY',
          occurredAt: ago(60),
          attributes: {},
        },
      })
      const cover = (i: number) => '/api/v2/media/' + images[i] + '/content'
      const room = await tx.room.create({
        data: {
          appId,
          hostId: a,
          activeHostKey: a,
          name: '城市夜话',
          topic: '分享今天的旅行见闻',
          tags: [],
          settings: {},
          coverUrl: cover(0),
        },
      })
      const roomId = room.id
      await tx.roomMember.createMany({
        data: [
          { appId, roomId, userId: a, role: 'host' },
          { appId, roomId, userId: b },
        ],
      })
      await tx.roomInvitation.create({ data: { appId, roomId, inviterId: a, inviteeId: c } })
      await tx.roomReservation.create({ data: { appId, roomId, userId: users[4] } })
      await tx.roomAccessPass.create({
        data: { appId, roomId, userId: b, source: 'join', amountPaid: 0, currency: 'COIN' },
      })
      await tx.roomMessage.create({
        data: { appId, roomId, senderId: a, body: '欢迎分享你喜欢的咖啡馆！', attributes: {} },
      })
      await tx.poolMatch.create({
        data: {
          appId,
          requestId: randomUUID(),
          roomId,
          reporterId: a,
          hostId: a,
          challengerId: b,
          winnerId: b,
          mode: 'friendly',
          settledAt: ago(20),
        },
      })
      const conversation = await tx.conversation.create({
        data: {
          appId,
          externalId: 'direct:' + [a, b].sort().join(':'),
          title: '周末约拍',
          attributes: {},
          lastMessageAt: ago(15),
        },
      })
      const conversationId = conversation.id
      for (const userId of [a, b]) {
        await tx.conversationMember.create({ data: { appId, conversationId, userId } })
        await tx.conversationState.create({ data: { appId, conversationId, userId } })
      }
      await tx.directMessage.create({
        data: {
          appId,
          conversationId,
          senderId: b,
          body: '周六下午两点见！',
          sentAt: ago(15),
          attributes: {},
        },
      })
      const group = await tx.chatGroup.create({
        data: {
          appId,
          name: '周末摄影小队',
          color: '#2474EE',
          avatarId: images[3],
          lastSeq: 1,
          members: { create: [a, b, c].map((userId) => ({ userId, joinedSeq: 0, readSeq: 1 })) },
        },
      })
      await tx.chatGroupMessage.create({
        data: {
          groupId: group.id,
          senderId: a,
          seq: 1,
          externalId: randomUUID(),
          digest: digest('集合'),
          kind: 'text',
          text: '本周在书屋门口集合。',
        },
      })
      await tx.leaderboard.create({ data: { appId, key: 'runner', name: '城市跑酷榜', source: 'score' } })
      const currency = 'COIN',
        metadata = { demo: true }
      const productId = 'local.demo.500',
        transactionId = 'demo-' + randomUUID()
      await tx.storeProduct.create({
        data: {
          appId,
          productId,
          name: '500 金币体验包',
          price: 4.99,
          priceCurrency: 'USD',
          grantAmount: 500,
          grantCurrency: currency,
          attributes: metadata,
        },
      })
      await tx.purchaseTransaction.create({
        data: { appId, userId: a, transactionId, productId, amountGranted: 500, metadata },
      })
      await tx.paymentAttempt.create({
        data: { appId, userId: a, transactionId, productId, status: 'completed' },
      })
      await tx.dailyRewardClaim.create({
        data: { appId, userId: b, rewardDate: ago(10), rewardAmount: 10, currency, streak: 1 },
      })
      await tx.userReferral.create({
        data: { appId, inviterId: c, inviteeId: b, inviteCode: 'DEMO2026', reward: 20, currency },
      })
      for (const [i, userId] of users.entries()) {
        const amount = [500, 10, 20, 80, 120, 230][i]
        await tx.wallet.create({ data: { appId, userId, currency, balance: amount - (i === 0 ? 80 : 0) } })
        await tx.walletTransaction.create({
          data: {
            appId,
            userId,
            type: ['purchase', 'daily_reward', 'referral'][i] || 'credit',
            amount,
            balanceAfter: amount,
            currency,
            metadata,
            note: '本地示例',
            createdAt: ago(12),
          },
        })
      }
      for (const [i, type] of ['avatar_frame', 'direct_gift'].entries()) {
        const name = ['森林相框', '午后咖啡'][i],
          imageUrl = cover(i),
          price = [60, 20][i]
        const product = await tx.catalogProduct.create({
          data: { appId, type, name, imageUrl, price, code: 'demo_' + type, attributes: metadata },
        })
        const order = await tx.shopOrder.create({
          data: {
            appId,
            userId: a,
            productId: product.id,
            requestId: randomUUID(),
            productName: name,
            productType: type,
            imageUrl,
            amount: price,
            currency,
          },
        })
        await tx.walletTransaction.create({
          data: {
            appId,
            userId: a,
            type: 'shop',
            amount: -price,
            balanceAfter: i ? 420 : 440,
            currency,
            metadata,
            referenceId: order.id,
            referenceType: 'shop_order',
          },
        })
        if (i === 0) {
          const inventory = await tx.inventoryItem.create({
            data: { appId, userId: a, productId: product.id, type, name, imageUrl, acquiredAt: new Date() },
          })
          await tx.userEquipment.create({
            data: { appId, userId: a, slot: type, inventoryItemId: inventory.id },
          })
        } else
          await tx.directGiftDelivery.create({
            data: { appId, orderId: order.id, conversationId, recipientId: b },
          })
      }
      const bottle = await tx.driftBottle.create({
        data: {
          appId,
          userId: a,
          requestId: randomUUID(),
          body: '你最喜欢哪个城市？',
          pickerId: b,
          pickedAt: ago(30),
          status: 'picked',
        },
      })
      const bottleId = bottle.id
      await tx.driftBottleReply.create({
        data: {
          appId,
          userId: b,
          bottleId,
          requestId: randomUUID(),
          type: 'text',
          body: '杭州，尤其是春天。',
        },
      })
      await tx.driftBottleCatch.create({ data: { appId, userId: b, bottleId, requestId: randomUUID() } })
      const day = new Date().toISOString().slice(0, 10)
      await tx.driftBottleUsage.createMany({
        data: [
          { appId, userId: a, day, thrown: 1 },
          { appId, userId: b, day, picked: 1 },
        ],
      })
      await tx.videoCall.create({
        data: {
          appId,
          requestId: randomUUID(),
          callerId: a,
          calleeId: b,
          callerSession: sessions[0],
          calleeSession: sessions[1],
          status: 'ended',
          createdAt: ago(130),
          acceptedAt: ago(129),
          endedAt: ago(125),
          callerSeenAt: ago(125),
          calleeSeenAt: ago(125),
        },
      })
      await tx.videoPresence.create({ data: { userId: a, sessionId: sessions[0], seenAt: ago(125) } })
      for (const [businessType, name, resultId] of [
        ['create_group', '创建群组', group.id],
        ['create_place_list', '创建地点清单', lists[0]],
      ]) {
        await tx.businessFee.create({
          data: {
            appId,
            businessType,
            name,
            description: '本地演示，未启用收费',
            price: 0,
            period: 'lifetime',
          },
        })
        await tx.businessUsage.create({
          data: {
            appId,
            userId: a,
            businessType,
            requestId: randomUUID(),
            digest: digest(businessType),
            outcome: 'disabled',
            price: 0,
            resultId,
          },
        })
      }
      const transport = 'mock',
        bundleId = 'local.demo.test'
      const config = await tx.pushConfig.create({
        data: { appId, transport, bundleId, teamId: 'DEMO', keyId: 'DEMO', events: [], enabled: false },
      })
      const device = await tx.pushDevice.create({
        data: {
          appId,
          userId: a,
          sessionId: sessions[0],
          installation: digest(randomUUID()),
          tokenHash: digest('demo'),
          token: 'demo',
          environment: 'sandbox',
          transport,
          bundleId,
          permission: 'denied',
          enabled: false,
        },
      })
      await tx.pushJob.create({
        data: {
          appId,
          userId: a,
          deviceId: device.id,
          revision: config.revision,
          transport,
          eventType: 'note.commented',
          event: metadata,
          dedupe: digest(randomUUID()),
          status: 'simulated',
          attempts: 1,
          dueAt: ago(100),
        },
      })
      await tx.migrationRecord.create({ data: { ...marker, newId: a, checksum: digest('test-v1') } })
    },
    { timeout: 60000 },
  )
} finally {
  await db.$disconnect()
}
