import { serve } from '@hono/node-server'
import { Hono } from 'hono'

const app = new Hono()

// 🗄️ In-memory stores
const users = new Map()
// userId -> { balance: number }

const transfers = new Map()
// transferId -> {
//   from, to, amount,
//   status: 'pending' | 'approved' | 'disputed'
// }

let transferCounter = 1

// =========================
// 🏠 ROOT
// =========================
app.get('/', (c) => {
  return c.json({ message: 'Payment API running' })
})

// =========================
// ⭐ DEPOSIT / STAR PAYMENT
// =========================
app.post('/deposit', async (c) => {
  const { userId, amount } = await c.req.json()

  if (!users.has(userId)) {
    users.set(userId, { balance: 0 })
  }

  const user = users.get(userId)
  user.balance += amount

  return c.json({
    message: 'Deposit successful',
    balance: user.balance
  })
})

// =========================
// 💸 CREATE TRANSFER (SUGGEST)
// =========================
app.post('/transfer/create', async (c) => {
  const { from, to, amount } = await c.req.json()

  const sender = users.get(from)

  if (!sender || sender.balance < amount) {
    return c.json({ error: 'Insufficient balance' }, 400)
  }

  const id = transferCounter++

  transfers.set(id, {
    id,
    from,
    to,
    amount,
    status: 'pending'
  })

  return c.json({
    message: 'Transfer created (pending approval)',
    transferId: id
  })
})

// =========================
// ✅ APPROVE TRANSFER
// =========================
app.post('/transfer/approve', async (c) => {
  const { transferId } = await c.req.json()

  const role = c.req.header('x-role') // admin | user
  const actorId = c.req.header('x-user-id')

  const transfer = transfers.get(transferId)

  if (!transfer) {
    return c.json({ error: 'Transfer not found' }, 404)
  }

  // 🔐 Authorization rules
  if (role !== 'admin') {
    // only creator can approve their own transfer
    if (transfer.from !== actorId) {
      return c.json({ error: 'Unauthorized' }, 403)
    }
  }

  if (transfer.status !== 'pending') {
    return c.json({ error: 'Not pending' }, 400)
  }

  const sender = users.get(transfer.from)
  const receiver = users.get(transfer.to) || { balance: 0 }

  if (sender.balance < transfer.amount) {
    return c.json({ error: 'Insufficient funds' }, 400)
  }

  sender.balance -= transfer.amount
  receiver.balance += transfer.amount
  users.set(transfer.to, receiver)

  transfer.status = 'approved'
  transfer.approvedBy = actorId
  transfer.approvalRole = role

  return c.json({ message: 'Approved', transfer })
})

// =========================
// ⚠️ DISPUTE TRANSFER
// =========================
app.post('/transfer/dispute', async (c) => {
  const { transferId, reason } = await c.req.json()
  const { userId, role } = getAuth(c)

  const transfer = transfers.get(transferId)

  if (!transfer) {
    return c.json({ error: 'Transfer not found' }, 404)
  }

  // 🔐 Authorization
  const isParticipant =
    transfer.from === userId || transfer.to === userId

  if (role !== 'admin' && !isParticipant) {
    return c.json({ error: 'Unauthorized' }, 403)
  }

  // 🚫 Block only these states
  if (transfer.status === 'disputed') {
    return c.json({ error: 'Already disputed' }, 400)
  }

  if (transfer.status === 'approved') {
    return c.json({ error: 'Already approved' }, 400)
  }

  // ✅ Allow dispute in all other states
  transfer.status = 'disputed'
  transfer.disputedBy = userId
  transfer.disputeReason = reason

  return c.json({
    message: 'Transfer disputed',
    transfer
  })
})

app.post('/transfer/subscribe', async (c) => {
  const { transferId, note } = await c.req.json()
  const { userId, role } = getAuth(c)

  const transfer = transfers.get(transferId)

  if (!transfer) {
    return c.json({ error: 'Transfer not found' }, 404)
  }

  // 🔐 Only buyer or admin
  const isBuyer = transfer.to === userId

  if (role !== 'admin' && !isBuyer) {
    return c.json({ error: 'Only buyer can confirm conveyance' }, 403)
  }

  // 🚫 Invalid states
  if (transfer.status === 'approved') {
    return c.json({ error: 'Already approved' }, 400)
  }

  if (transfer.status === 'disputed') {
    return c.json({ error: 'Cannot convey during dispute' }, 400)
  }

  // ✅ Move to proof state
  transfer.status = 'proof_submitted'
  transfer.meta = {
    ...transfer.meta,
    conveyNote: note,
    conveyedBy: userId,
    conveyedAt: Date.now()
  }

  return c.json({
    message: 'Conveyance submitted (awaiting approval)',
    transfer
  })
})

// =========================
// 📊 GET USER BALANCE
// =========================
app.get('/user/:id', (c) => {
  const id = c.req.param('id')
  const user = users.get(id)

  if (!user) {
    return c.json({ error: 'User not found' }, 404)
  }

  return c.json(user)
})

// =========================
// 📄 GET TRANSFER
// =========================
app.get('/transfer/:id', (c) => {
  const id = Number(c.req.param('id'))
  const transfer = transfers.get(id)

  if (!transfer) {
    return c.json({ error: 'Transfer not found' }, 404)
  }

  return c.json(transfer)
})

// =========================
// 🚀 START SERVER
// =========================
serve({
  fetch: app.fetch,
  port: 3000
}, (info) => {
  console.log(`Server is running on http://localhost:${info.port}`)
})
