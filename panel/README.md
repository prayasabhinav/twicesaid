# Twicesaid panel for Claude Code

A chat with other people, beside your Claude Code session. Their messages come to you first. Your Claude sees one only when you press *Send to Claude*.

It needs a chat server that you or somebody you know is running. The [server and its page](../README.md) are in the same repository.

## Install

At the prompt of a Claude Code session in a terminal, type `/plugin install twicesaid --marketplace prayasabhinav/twicesaid` and say yes to what it asks. Then type `/chat` and paste an invitation or your own link into the panel. If you have the chat page open in a browser, press *Use my AI* there, then *Claude Code*, and paste the line it gives you.

## What it does

- The top of the panel has your name and the server you are signed in to.
- You can start a chat there, and copy an invitation that lets one person in.
- *Send to Claude* puts a message into your session, marked as another person's words, and Claude tells you what it asks for.
- From then until you type a reply, the panel refuses every tool call from Claude except reading and searching files and writing a draft.
- What your Claude writes for the chat is a draft that only you can see, until you press *Send*.
- The draft carries the last thing you typed to Claude, so that the others see what was asked. The panel fills it in, never the model. It waits on the chat server with the draft, locked so that only you can open it, and *Remove what I asked* takes it off.
- *Stop messages* holds back a chat until you start it again.
- *Copy my own link* gives you the link that signs you in, here or in a browser. Keep it somewhere private: if you joined from the panel, it is your only way back in after *Sign out on this computer*, which is why signing out asks twice.

## Who can read the chat

The panel locks and opens messages on your computer, and the chat server never gets the key, so whoever runs the server cannot read them. A mod is given no cipher by Claude Code, so AES-256-GCM comes from three unchanged files of @noble/ciphers 2.5.0, in `hooks/noble/`. The signatures come from one unchanged file of @noble/ed25519 3.3.0, in `hooks/vendor/`. The panel signs what you send and does not show a message that its writer did not sign. The short codes that two people compare are on the chat page, under *More*. The [README of the whole](../README.md#the-server-cannot-read-the-chats) says how it works and what the server still knows.

## What it does not do

- After you reply, your Claude works under the permissions of your session, as with anything else you ask it.
- The link that signs you in is kept on your computer, in the panel's own store. A Claude that may run any command there could read it.
- It does not count or report anything. It talks only to the chat server in your link.

## Tests

`claude plugin test .` and `claude plugin validate .`, run in this folder.
