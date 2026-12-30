// The SHA-256 of the chat page that belongs with this panel, so that the panel can tell whether the server sends that page and no other.
// Nothing here runs. The panel, in register.tsx, compares with it. A test fails when the page has changed and this has not. The failed test prints the number it should be.
//
// SCHEMATIC
//
//   public files -> page.mjs -> SHA-256 -> this number        a server's page -> the panel -> SHA-256 -> the same number, or not
export const PAGE_NUMBER = 'faeee6c5f0d12f1b5fec935c1b57a160bf8a62477aa762ebd9f9b38e63f5b3e4';
