# Approved behaviors

Each file in `rules/` is a behavior the project owner recorded in the browser and
approved. Treat them as requirements: you may redesign anything around them, but
these outcomes must keep holding.

- Read a rule in plain English: `npx keep-this list`
- Check all of them: `npx keep-this check`
- Check one: `npx keep-this check <rule-id>`

Results:
- **PASS**: the behavior still holds.
- **FAIL**: your change broke it. The output names the step and a trace in `.keep-this/results/`.
- **UNVERIFIED**: an element the rule refers to could not be identified (renamed, removed,
  or now ambiguous). This is not a pass. Restore the element or its test id, or ask the
  owner to re-record the rule.

Do not edit or delete a rule to make a check pass unless the owner asked for that
behavior to change. If they did, change the rule in the same pull request.
