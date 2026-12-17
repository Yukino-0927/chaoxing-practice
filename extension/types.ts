export type Question = {
  kind: 'single' | 'multiple' | 'boolean' | 'unknown'
  stem: string
  options: { id: string; text: string }[]
}
export type Answer = {
  status: 'answered' | 'uncertain'
  selectedIds: string[]
  explanation: string
}
export type Item = {
  localId: string
  question: Question
  skip?: string
  selected: string[]
}
export type Scan = { path: string; items: Item[]; frames: string[] }
export type Command = { type: 'locate' | 'apply'; item: Item; answer?: Answer }
declare global {
  interface Window {
    practiceVersion?: string
    scanPractice?: () => Promise<Scan>
  }
}
