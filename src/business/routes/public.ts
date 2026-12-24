import recordings from './recordings.js'
import placeActions from './place-actions.js'
import placeProfiles from './place-profiles.js'
import groups from './groups.js'
import businessFees from './business-fees.js'
import placeLists from './place-lists.js'
import placeNotes from './place-notes.js'
import placeComments from './place-comments.js'
import placeRelations from './place-relations.js'
import places from './places.js'
import videoCalls from './video-calls.js'
import type { FastifyInstance } from 'fastify'
import bottleRoutes from './bottles.js'
import directFeatures from './direct-features.js'
import roomGiftRoutes from './room-gifts.js'
import poolMasterRoutes from './pool-master.js'
import gameRoutes from './games.js'
import minePartyRoutes from './mine-party.js'
import shopRoutes from './shop.js'
import discoverRoutes from './discover.js'
import contentRoutes from './contents.js'
import socialRoutes from './social.js'
import recordRoutes from './records.js'
import budgetRoutes from './budgets.js'
import roomRoutes from './rooms.js'
import walletRoutes from './wallet.js'
import miscRoutes from './misc.js'
import searchRoutes from './search.js'
import referralRoutes from './referrals.js'

export default async function publicRoutes(app: FastifyInstance) {
  await app.register(recordings)
  await app.register(places, { prefix: '/places' })
  await app.register(placeRelations)
  await app.register(placeProfiles)
  await app.register(placeActions)
  await app.register(groups)
  await app.register(businessFees)
  await app.register(placeLists)
  await app.register(placeNotes)
  await app.register(placeComments)
  await app.register(discoverRoutes, { prefix: '/discover' })
  await app.register(discoverRoutes, { prefix: '/activities', mode: 'activity' })
  await app.register(contentRoutes, { prefix: '/contents' })
  await app.register(roomGiftRoutes)
  await app.register(gameRoutes)
  await app.register(poolMasterRoutes)
  await app.register(minePartyRoutes)
  await app.register(socialRoutes, { prefix: '/users' })
  await app.register(socialRoutes, { prefix: '/social' })
  await app.register(recordRoutes, { prefix: '/records' })
  await app.register(budgetRoutes)
  await app.register(videoCalls)
  await app.register(roomRoutes)
  await app.register(bottleRoutes, { prefix: '/bottles' })
  await app.register(directFeatures)
  await app.register(shopRoutes, { prefix: '/shop' })
  await app.register(walletRoutes, { prefix: '/wallet' })
  await app.register(miscRoutes)
  await app.register(searchRoutes)
  await app.register(referralRoutes, { prefix: '/referrals' })
}
