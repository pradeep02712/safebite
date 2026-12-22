# How AI was used

I built SafeBite with Claude Code. This file records what it did, what was checked, and what went wrong.

## How the work was split

- **Mine:** the choice of project and name, the order of work, when to start each phase, the accounts and keys.
- **Claude Code:** research, design proposals, code, tests and documentation, in phases I started one at a time.
- **In the product:** Gemini understands messages and picks tools. It makes no safety or payment decision.

## Mistakes that checks caught

| What went wrong | How it was found | What changed |
|---|---|---|
| The origin check blocked scripts and would have blocked our own page behind an HTTPS proxy | Trying the running server | Replaced it, starting from failing tests |
| "is it ok" counted as agreeing to an order | A list of phrases that must not count | Tightened the consent rule |
| After a model failure, an outdated preview could still be confirmed | Reviewing the agent code | Previews are withdrawn before the model runs |
| The chat page went blank on the first message in current Chrome | Using the app in a real browser | Fixed the cause and added an error screen |
| The production image crashed at startup because a needed package was marked as development-only | Running the real image on an empty database | Moved it to the production packages |
| The random order test reported an unconfirmed large order | The test itself. The order was fine and the test was wrong | Judged from the totals actually sent, plus a direct test of the race |

## How to check the claims

`npm test` covers the rules, races and attacks. `npm run evals` measures Genie with the real model. Its judge reads the
original data files and does not share code with the safety rules.
