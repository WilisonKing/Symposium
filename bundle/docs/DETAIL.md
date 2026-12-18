# Symposium v0.2.1

Symposium adds a discussion mode to DeepSeek Harness. The chair convenes the enabled roles, summarizes their views in a comparison table, and leaves decisions to you. Speeches and round markers stay in the conversation history.

Install `dsh-symposium` in **Plugins → Add plugin** using the npm registry or the mainland China mirror. If you have `@local/dsh-symposium`, remove that package before installing the new package. Your scenario files remain in their original directories.

## Start a discussion

1. Create a session and select **Symposium**.
2. Open **会饮配置** beside the message composer. Create or select a scenario, then configure its flow, chair instructions, and roles.
3. Give the chair the topic and scope. Select models from your DSH configuration, or have the roles follow the main conversation model.

With **blind, then open**, roles review independently in round one. Later rounds are sequential and expose earlier speeches from the same round. The chair can explicitly bring forward issues from previous rounds. The chat shows the dispatch mode and the number of seats that responded.

## Share a scenario

Workspace scenarios live in `.symposium/scenarios/<id>/`. Personal scenarios live in `$DSH_HOME/symposium/scenarios/<id>/`. A scenario contains `scenario.json` and a `roles/` directory. Each role has a `role.json` card and may also have a `SKILL.md` handbook. Copy the included `examples/code-quality-review` folder to either scenario root to try a three-seat review. Its seats follow the main conversation model.

The DSH compatibility range is `>=0.3.0-rc.1 <0.4.0`. This release was exercised on DSH Desktop `0.3.0-rc.1`. Roles are intended for discussion and research. The tool guard covers a defined set of write and delegation tools. Use DSH permissions for workspace access control.
