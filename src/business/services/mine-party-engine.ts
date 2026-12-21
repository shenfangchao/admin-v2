export type Outcome = 'win' | 'lose'
export type Tile = { mine: boolean; adjacent: number; revealed: boolean; flagged: boolean }
export const COLUMNS = 8
export const ROWS = 7
export const MINE_COUNT = 8

export class MineRound {
  tiles: Tile[] = Array.from({ length: COLUMNS * ROWS }, () => ({
    mine: false,
    adjacent: 0,
    revealed: false,
    flagged: false,
  }))
  status: 'ready' | 'playing' | Outcome = 'ready'
  safeCount = 0
  get flagCount(): number {
    return this.tiles.filter((tile) => tile.flagged).length
  }
  get correctFlags(): number {
    return this.tiles.filter((tile) => tile.mine && tile.flagged).length
  }
  private checkWin() {
    if (this.status === 'playing' && this.flagCount === MINE_COUNT && this.correctFlags === MINE_COUNT)
      this.status = 'win'
  }
  private random: () => number
  constructor(random: () => number = Math.random) {
    this.random = random
  }
  neighbors(index: number): number[] {
    const x = index % COLUMNS,
      y = Math.floor(index / COLUMNS),
      result: number[] = []
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && x + dx >= 0 && x + dx < COLUMNS && y + dy >= 0 && y + dy < ROWS)
          result.push((y + dy) * COLUMNS + x + dx)
      }
    return result
  }
  private plant(first: number) {
    const candidates = this.tiles.map((_, i) => i).filter((i) => i !== first)
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      ;[candidates[i], candidates[j]] = [candidates[j]!, candidates[i]!]
    }
    candidates.slice(0, MINE_COUNT).forEach((i) => {
      this.tiles[i]!.mine = true
    })
    this.tiles.forEach((tile, i) => {
      tile.adjacent = this.neighbors(i).filter((n) => this.tiles[n]!.mine).length
    })
    this.status = 'playing'
  }
  reveal(index: number): boolean {
    const tile = this.tiles[index]
    if (!tile || tile.revealed || tile.flagged || this.status === 'win' || this.status === 'lose')
      return false
    if (this.status === 'ready') this.plant(index)
    tile.revealed = true
    if (tile.mine) this.status = 'lose'
    else {
      this.safeCount++
      this.checkWin()
    }
    return true
  }
  flag(index: number) {
    const tile = this.tiles[index]
    if (!tile || tile.revealed || this.status === 'win' || this.status === 'lose') return
    if (!tile.flagged && this.flagCount >= MINE_COUNT) return
    tile.flagged = !tile.flagged
    this.checkWin()
  }
  // 演示只根据已翻开的数字推断，不读取未翻开格子的雷信息。
  nextDemoMove(): number | undefined {
    const unknown = this.tiles.map((t, i) => (!t.revealed && !t.flagged ? i : -1)).filter((i) => i >= 0)
    for (const [i, tile] of this.tiles.entries()) {
      if (!tile.revealed || tile.mine) continue
      const near = this.neighbors(i),
        closed = near.filter((n) => !this.tiles[n]!.revealed && !this.tiles[n]!.flagged)
      const flags = near.filter((n) => this.tiles[n]!.flagged).length
      if (closed.length && tile.adjacent - flags === closed.length) {
        this.flag(closed[0]!)
        return undefined
      }
      if (closed.length && tile.adjacent === flags) return closed[0]
    }
    const choices = unknown.filter((i) => !this.tiles[i]!.flagged)
    return choices[Math.floor(this.random() * choices.length)]
  }
}

export type MineEngineState = { tiles: Tile[]; status: MineRound['status']; safeCount: number }
export function restoreMineEngine(state: MineEngineState) {
  const engine = new MineRound()
  engine.tiles = state.tiles
  engine.status = state.status
  engine.safeCount = state.safeCount
  return engine
}
export function mineEngineState(engine: MineRound): MineEngineState {
  return { tiles: engine.tiles, status: engine.status, safeCount: engine.safeCount }
}
