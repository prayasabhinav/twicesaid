// The SHA-256 of the chat page that belongs with this panel, so that the panel can tell whether the server sends that page and no other.
// Nothing here runs. The panel, in register.tsx, compares with it. A test fails when the page has changed and this has not. The failed test prints the number it should be.
//
// SCHEMATIC
//
//   public files -> page.mjs -> SHA-256 -> this number        a server's page -> the panel -> SHA-256 -> the same number, or not
export const PAGE_NUMBER = '34bdb94fd0a4d2bc4926fd7e32d5420359e0ed58d9674e2f5c715ae59d243dad';
