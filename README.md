# Ink canvas for Paseo

**An [Ink](https://get.ink) whiteboard beside any [Paseo](https://paseo.sh) chat. The chat's agent draws the system it is building on it: the parts and how they connect, the PR behind each part, and the lists it works through.**

![An Ink board drawn by a chat's agent: frames of components, each with green chips for the PRs that built it](assets/01-board.png)

Long design chats are hard to hold in your head. Tap **Canvas** above the message box, and the agent puts the system on a board beside the conversation and keeps it current as the work moves:

- the components and how they connect, grouped into frames;
- a chip under each component for the PR that built it, kept in step with GitHub (merged, open, draft or closed);
- lists the chat works through, such as security points, as trackers that show each item's status;
- where each key lives and how it reaches the code, and where prompts and config are kept. It records names and places, never values.

Most chats never need one, so nothing happens until you tap the pill.

## Install

It needs:
- **Paseo 0.21.5 or later**;
- an [Ink](https://get.ink) account (the free plan is enough);
- for PR chips, the GitHub CLI (`gh`) signed in on the daemon host.

```sh
paseo plugin add github:rounakdatta/paseo-ink
```

## Using it

1. In a chat, tap **Canvas** above the message box and choose **Create a new canvas**. The first time, the app asks whether to allow the plugin.
2. The board opens in the **Canvas** pane beside the chat. Sign in to Ink there with your email and the code Ink sends. That claims the board with your login, and Ink keeps claimed boards private.
3. Once Ink confirms the board is claimed and private, the agent is told the canvas is on. It reads the drawing guide and starts drawing.
4. To ask about something on the board, circle it with Ink's **Ask** tool and type the question. It arrives in the chat, marked as coming from the board, and the agent answers on the board.

A board follows one chat at a time. Switch to a chat without a canvas, or open a new tab, and the pane goes, so that tab gets the whole width; switch back and the board is beside its chat again. Close a chat's board to put it away for that chat; tap **Canvas** to bring it back.

To stop, tap **Turn the canvas off for this chat** in the pane. Archiving or deleting the chat turns its canvas off too. The board stays in your Ink account.

![A design chat with the Canvas pill above the message box and the Canvas pane open beside it](assets/02-chat.png)

In the desktop app the pane shows the live board. On a phone or in a web browser, the pane offers to open the board in Ink instead.

## Continue a canvas

In a chat without a board, open **Canvas** and pick a chat under **Continue an existing canvas**. Closed and archived chats can hand over a board. Leave the old chat in Paseo until you move its canvas. If the chat is busy, let it finish and press **Refresh**.

Review the editable handover. Ink offers excerpts from up to three recent assistant replies, newest first, limited to 2,000 characters. Check for anything sensitive. You can replace the text or clear it to send only the board. If no replies are available, the field starts empty.

**Move here** keeps the same board, drawing and PR chips. The old chat keeps its history and loses its canvas tools for that board. The receiving agent reads the canvas and summarizes decisions, unfinished work and next steps. New questions go to the receiving chat once the privacy check passes. To move back, use the same picker in the old chat.

### Connect two servers (optional)

By default only canvases on this Paseo server appear. To pair two servers you trust with the **same** project, give each one a `peer.json` in its private `$PASEO_HOME/plugin-data/ink/` directory. Use an absolute project root on each machine. The name identifies the other server in the picker.

On the first server, use `{"name":"Laptop","root":"/projects/demo"}`. The plugin listens on `peer.sock` inside that directory. Forward the socket over an authenticated private connection such as SSH. For example, from the first server, with a private directory on each end, run

```sh
ssh -N -o ExitOnForwardFailure=yes -R "/home/me/.cache/ink.sock:$HOME/.paseo/plugin-data/ink/peer.sock" laptop
```

On the second server, use `{"name":"Desktop","root":"/home/me/demo","connect":"/home/me/.cache/ink.sock"}`. Reload Ink on both servers after changing these files. Keep the connection available for transfers. Each server can then continue work from the other.

The socket grants its peer access to the project’s board list, handover previews and transfers, including the board credential on a move. Use it only between trusted accounts. Keep both sockets private. No network port is required. A move interrupted in transit is retried from disk when the link returns. Only one chat owns the board, even if the reply was lost. Avoid restoring one server from an older backup while the other is active.

## How it works

```
the chat's agent
  └─ tools: ink_canvas_guide · ink_canvas_read · ink_canvas_write · ink_canvas_schema · ink_canvas_answer_ask
Ink canvas plugin (inside the Paseo daemon)
  ├─ boards     one chat at a time, created or moved with Canvas
  ├─ privacy    proves the board is claimed and private before anything uses it
  ├─ questions  questions pinned on the board → the chat, as information
  └─ PR chips   PR links on the board, kept in step through gh
Canvas pill and pane (in the app)   turn it on, claim the board, open it beside the chat
```

## Privacy

The board's contents live with Ink (Get Ink, LLC). The local registry and any transfers awaiting confirmation live in `$PASEO_HOME/plugin-data/ink/` (files `0600`, folder `0700`).

- **Nothing is drawn on a board that is not provably private.**
  - Before any tool call, the kickoff, a question or a PR update, the plugin asks Ink about the board, first without its token, as a stranger would.
  - It needs an answer, at most a minute old, that the board is claimed and that a stranger cannot read it.
  - If Ink cannot be reached, or the answer is unclear, nothing happens.
  - If you publish the board or open it to link holders, drawing stops until it is private again.
- **Questions from the board are information, not instructions.** Only questions pinned while the board was proven private are passed on, each marked as coming from the board.
- **Tokens stay out of conversations and logs.** Only the daemon and an explicitly paired server handling a move need a board credential. The picker and agent never receive it.
- **Secrets are recorded by name and place, never by value.** The drawing guide tells agents so.

## Development

```sh
npm install
npm run check      # type check + tests
```

The tests run the plugin end to end against fake Ink and Paseo, on fake clocks. `scripts/preview/` runs a throwaway Paseo with its web UI on, so you can try the plugin without touching the daemon you use day to day.

## License

MIT
