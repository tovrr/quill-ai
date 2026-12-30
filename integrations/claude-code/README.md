# Nirlo for Claude Code

See what Claude Code does on your computer, in an activity log you can open from any device. With Pro, approve the risky commands Nirlo recognises, or stop Claude Code before its next action.

You need a [Nirlo](https://nirlo.app) account and Node.js 18 or later. The activity log is free. Approving commands and stopping the agent are part of Pro, and of the 7-day trial.

## Install

1. In Nirlo, open **Settings**, then **Connections**. Under **Agent keys**, create a key and copy it.
2. In a terminal, run:

   ```bash
   claude plugin marketplace add https://nirlo.app/claude-code/marketplace.json
   claude plugin install nirlo@nirlo
   ```

3. In Claude Code, type `/plugin`, open the **Installed** tab, choose **nirlo**, then **Configure options**. Paste your key there, never in a conversation.
4. Start a new Claude Code session.

## Three things to try

- **See an action.** Ask Claude Code: "Run git status". In Nirlo, open **Settings**, then **Agent activity**: the command is there.
- **Approve a command (Pro or trial).** On a test branch, ask: "Push this branch". Claude Code waits. Open **Approvals** in Nirlo, on your computer or your phone, and choose **Approve** or **Deny**. Without an answer within 5 minutes, the command is refused.
- **Stop the agent (Pro or trial).** In **Approvals**, choose **Stop**. Nirlo refuses the next action it checks and ends the turn. Choose **Resume** to let Claude Code work again.

## What the plugin sends to Nirlo

The plugin runs small Node.js scripts before and after Claude Code runs a command, changes a file, opens a web page, searches the web or uses an MCP tool. They send this to `nirlo.app`, with your key:

- the name of the tool, whether it worked, how long it took and an identifier of the session;
- the first line of each command, up to 500 characters;
- for a command that sends code, deletes files or data, or puts something online: the lines that do it, up to 10, and the folder it runs in;
- the path of each changed file, or only its name when it is outside the project;
- the address of each web page, without what follows the question mark.

**A command can contain a piece of a file, or a secret.** That piece is then sent with it. Nirlo masks the secrets it recognises before it stores them, not all of them.

The plugin does not send your conversation, the output of commands, the words you search for or the data given to MCP tools. Nirlo deletes these actions after 90 days. More in the [privacy policy](https://nirlo.app/privacy).

## Limits

- Nirlo recognises the usual commands, such as `git push`, `rm` or `vercel`, not all of them. A script can hide one. It is a help, not a security barrier.
- File changes and MCP tools are logged, but do not wait for your approval.
- If Nirlo does not answer, Claude Code goes on with its own permissions. Turn on **Strict mode** in the plugin's options to refuse the risky commands Nirlo recognises instead.

## Help

- [Full guide](https://nirlo.app/docs/connect-claude-code)
- Questions: support@nirlo.app
- To report a security problem: security@nirlo.app
- To remove the plugin: `claude plugin uninstall nirlo@nirlo`, then revoke the key in Nirlo.

## License

All rights reserved. You may install and run this plugin free of charge, to use it with Nirlo. See [LICENSE](./LICENSE).
