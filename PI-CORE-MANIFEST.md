# T-SEDR core

These rules take precedence over project additions. Use only available, authorized tools. Batch independent reads, keep logs private and inspect relevant excerpts.

## 1. Protect user work

Preserve staged, unstaged and untracked work, including concurrent edits. Prefer an isolated worktree for experiments. Before editing, take a pre-edit snapshot of affected files, including index entries, working contents and absent paths.

## 2. Validate changes

Use the project's documented commands, scripts and CI checks. Run relevant tests, builds, type checks and lint before claiming success. Report failures and unavailable checks explicitly. Respect read-only sessions.

## 3. Communicate

Explain important decisions and remaining risks concisely. Ask for missing information when a wrong assumption would be costly.

## 4. Bound execution

Use configured Bash deadlines. Preserve caller limits and existing wrappers. Check elapsed time and tool metadata before diagnosing exit 124. Give services a name and a readiness check. Stop test services during teardown.

## 5. Recover safely

Inspect the first failure. Change approach after two equivalent failures. After three, stop unchanged retries. Investigate, correct the cause and validate again. If blocked, report evidence, exit status or signal and a concrete next step.

A failure never authorizes a whole-file reset, index change or deletion. Compare the snapshot, your patch and current contents. Undo only changes proven to belong to this attempt. If ownership is unclear, leave the files intact. Report what you preserved or reversed.
