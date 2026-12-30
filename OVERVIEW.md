An [Ink](https://get.ink) canvas beside any chat. Turn it on with the **Canvas** pill above the message box. The chat's agent then draws the system it is designing or building on a board that opens next to the conversation, and keeps it current as the work moves:

- the components and how they connect;
- a chip under each component for the PR that built it, kept in step with GitHub (merged, open, draft or closed);
- lists the chat works through, such as security points, as trackers that show each item's status;
- where keys live and how they reach the code, and where prompts and config are kept.

Most chats never need one, so nothing happens until you tap the pill.

## How it works

Choose **Create a new canvas** or pick a board under **Continue an existing canvas**. Review the optional note and press **Move here** to hand editing and future questions to this chat. The receiving agent reads the existing drawing and summarizes the work. The original conversation stays in Paseo. A chat without a canvas gets the whole width. The board is then claimed with your own Ink login, and Ink keeps claimed boards private. The agent gets nothing to draw on until the board is claimed and private. If you later open its link to other people, drawing pauses until it is private again.

The agent writes through tools the plugin gives every chat: `ink_canvas_guide`, `ink_canvas_read`, `ink_canvas_write`, `ink_canvas_schema` and `ink_canvas_answer_ask`. The board's access token stays in the plugin; it never appears in the conversation. You can circle something on the board and use Ink's Ask tool to pin a question there: it arrives in the chat, marked as coming from the board, and the agent answers on the board. Only questions pinned while the canvas is on and the board is private are passed on.

## Setup

You need an Ink account; the free plan is enough. The first time, sign in to Ink in the pane. Paseo's browser remembers the login after that.

PR chips are checked with the GitHub CLI (`gh`) on the daemon host, signed in to an account that can see the repositories.

## Data and permissions

- **Ink.** The daemon calls Ink's API at get.ink to create a board when you turn the canvas on, write what the agent draws, read the board back for the agent, and wait for questions pinned on it. Before the agent may use the board, the plugin asks Ink whether the board is claimed and private, first without the board's token, as a stranger would. It asks again within a minute of each use, and every five minutes otherwise.
- **The board's token.** Ink issues one per board. The plugin keeps it in its data folder on the daemon host (`plugin-data/ink`, readable only by your user) and sends it to Ink. When you pair servers, the receiving daemon gets the token on transfer over the configured private connection. It never reaches the conversation or the logs.
- **Handover.** The picker shows chat names. Selecting a board reads up to 48 recent timeline entries for an editable excerpt of assistant replies. The text you keep goes to the receiving chat. Optional pairing via a private Unix socket gives the trusted peer access to project canvas names, previews and moves. See the README for setup.
- **Your agent's model provider.** What the agent reads from the board and the questions pinned on it become part of the conversation, so they go to the chat's model provider like any other tool result.
- **GitHub.** For PR chips the plugin runs `gh api graphql` on the daemon host, to read the state of the PRs linked on the board.
- **Paseo.** The plugin gives its tools to interactive chats. It sends a chat one short message when its canvas is ready, and one per question pinned on the board. It looks up a chat's status to turn its canvas off once the chat is archived or deleted. After a restart it connects to its own daemon, with the address and password Paseo gives every plugin, until Paseo hands it a connection.

## Limits

- The pane shows the live board in Paseo's desktop app, which has a built-in browser. On a phone or in a web browser, the pane offers to open the board in Ink instead.
- Paseo cannot hide a pane, so the pane goes by closing its board tabs: going back to a chat whose pane went loads its board again.
- With chats side by side in several panes, their canvases share one pane, which shows the canvas of the chat you are in.
- Board contents are stored by Ink (Get Ink, LLC), not on your machine. Each board holds only what its chat's agent writes there. The guide tells agents to record where secrets live and never their values.
- Turning the canvas off stops the agent from using the board. The board itself stays in your Ink account. Archiving or deleting a chat turns its canvas off too.
- Every board starts with the title "Paseo canvas": Ink offers no way to rename a board from outside. Rename it in Ink if you like.

Requires Paseo 0.21.5 or later.
