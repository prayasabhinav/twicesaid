export type Message = {
  id: string; at?: number; n?: number; from: string; mine: boolean; byAI: boolean; text: string
  draft: boolean; missed: string[]; given: boolean
  turns: { asked: string; answer: string }[] | null; told: boolean; notice: boolean; sender: string
}
export type Chat = { id: string; name: string; stopped: boolean; askPrompt?: boolean; owner: boolean; members: string[]; others: { id: string; name: string; code: string }[]; messages: Message[] }
// rev: what the server called the last answer, so that the next one carries only what changed.
export type View = { isOn: boolean; problem: string; me: string; at: string; chats: Chat[]; rev?: string }
// An invitation this panel has just made.
export type Offer = { chatId: string; url: string }
// marks: messages sent to Claude whose turn has not begun. from: whose message Claude is held over, '' when it is not held.
export type Hold = { marks: { mark: string; from: string }[]; from: string }

// An invitation that was opened and not yet accepted.
export type Invited = { at: string; key: string; own: string; from: string; chat: string; askPrompt: boolean }

// What is being seen through. isOn: whether the switches are shown. open: each layer that is on, with when it was opened, the oldest first.
export type Through = { isOn: boolean; open: { id: string; layer: string; at: number }[] }

declare module 'claude-code' {
  interface PluginState {
    'twicesaid': { view: Shaped<View>; chosen: Shaped<string>; hold: Shaped<Hold>; invited: Shaped<Invited>; offered: Shaped<Offer>; asked: Shaped<string>; leaving: Shaped<boolean>; through: Shaped<Through>; tried: Shaped<number> }
  }
}
