# How AI was used

I built SafeBite with Claude Code. This file records what it did, what was checked, and what went wrong.

## How the work was split

- **Mine:** the choice of project and name, the order of work, when to start each phase, the accounts and keys.
- **Claude Code:** research, design proposals, code, tests and documentation, in phases I started one at a time.
- **Design:** I asked Claude Code to redesign the web app using Anthropic's public `frontend-design` skill. Later I asked for a second pass: it checked every screen with Playwright and axe on phone, tablet and desktop, then fixed what that found. When I found it too plain, it looked at the public pages of food and product sites for ideas, then drew the 46 dish pictures as code and built the live menu. I still found the allergy plate and the delivery rider average, so it modelled the plate, the street and every dish in 3D as code (`web/draw`) and rendered them with an open-source path tracer. I then gave it two screenshots of a food app's category pictures as a reference for sharpness, camera angle and bronze tableware, and it reworked our own models towards that look. Last, I asked for a clean and premium look across the whole app, so it moved every page to white, changed the typeface and rebuilt the delivery street as a white model. No code or artwork was taken from those sites or screenshots, and no image generator was used.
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
| Genie said there were no desserts and stopped, without offering anything else | The first complete eval with the real model | Search now returns the closest safe dishes |
| One eval case named a restaurant that does not exist, so its pass meant nothing | Checking the replies against the data | It now names a restaurant with injected text |
| Browsers could keep showing an old copy of the web app after an update | Using the app in a browser after a rebuild | The page is now checked for a new version on every visit |
| Genie switched restaurants in a group order and deleted a friend's dish, against its instructions | Trying a group order with the real model | The cart code now refuses it |
| A peanut allergy given only to the search tool was forgotten when a dish was added | Trying to break the live MCP server | Search now keeps allergens until the order is placed |
| "Onion" sent as an allergen blocked every dish, with no way back for an assistant | The same check | Tastes are refused for one call and not remembered |
| "Avoid peanuts, rice" in a search returned peanut dishes for a user with no saved allergy, although the chat understood it | Sending the same allergy in many wordings to the live server | Chat and search share one reader, tested with those wordings |
| "No peanuts, paneer tikka" blocked all dairy | Testing that shared reader | After a comma, a dish name is read as the dish wanted |
| Search ignored the usual budget, and "not Chinese" returned Chinese food | Judging the finished project against the brief, with everyday phrases sent to the MCP tools | Affordable dishes come first, and ruled-out dishes are left out |
| "Shell-fish" or "milk products" sent as an allergen blocked every dish | The same check | More spellings are understood. Unknown foods still block |
| "I'm Jain" in the chat was left to the model | The same check | Code enforces it, as it already did for "I'm vegetarian" |
| "Without paneer or chicken" searched for chicken | A new test for that wording | Each food in such a list is left out |
| An eval run used up the Gemini quota that the live site shares, and the live chat found dishes but then showed only an error | Sending a message to the live site after the run | Code finishes such a turn, and a model from another company can take over |
| Genie's health check said "ok" while every model refused, because nobody had chatted | Judging the live site against the brief | When it is quiet, the check asks the model itself |
| "Mushroom" sent as an allergen blocked every dish | The same check | It counts as a taste, unless the user says they are allergic |
| "Order 12 chicken biryani" found nothing, although "12 chicken biryani" did | The same check | A number before the dish is always a quantity |
| "Rice, but not peanuts" and "anything but peanuts" in a search returned peanut dishes for a user with no saved allergy | Sending more wordings to the live server, then trying 65 of them | The shared reader knows these and about 15 more ways to rule out a food |
| In the rain, Genie was told to suggest soup, chai and pakoda, which nobody here sells | Checking the hint against the dataset | It now names dishes sold in the user's city that pass their food rules |
| Genie never passed on a warning such as "delivery is measured from the city centre", although outside assistants were told | Reading every file against the brief | The warning comes before the order |
| The quantity buttons covered the dish name in a narrow cart | Using the app in a browser at tablet and phone width | The row now takes two lines there |
| "Swap the paneer for something less spicy" left an empty cart when the model stopped answering halfway | Holding five conversations with the live site at once | Code puts the cart back as it was |

## How to check the claims

`npm test` covers the rules, races and attacks. `npm run evals` measures Genie with the real model. Its judge reads the
original data files and does not share code with the safety rules.
