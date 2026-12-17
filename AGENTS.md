# Agent rules (apply to every task)
Source of truth: docs/PLAYBOOK.md (local only, never commit it). Read ONLY the line ranges I name; never echo file contents back. If a named range does not match the section I describe, find the section by its "## N." heading instead.
Shell is Windows PowerShell: no && chaining; use ; or separate commands.
Never edit packages/contracts or fixtures/*.json unless the prompt says so (captures go only in fixtures/raw/). Contract problems: write them to docs/DECISIONS.md and stop.
Coordinates are [lon,lat]; timestamps UTC ISO with Z; metres and seconds. Null stays null. Never invent data, coordinates or provider fields; verify SDK/API names against current docs.
Never substitute another weather variable for visibility.
Run each test command once per change; stop at the first failure, fix once, rerun; if still red, report in <=10 lines.
Final reply <=8 lines: files changed + test pass counts. No summaries or explanations.
Append each AI-tool use to docs/AI_DISCLOSURE.md (tool, purpose, date). Small commits; do not push.
