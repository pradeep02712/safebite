# Architecture

One Hono app serves the commerce API, the MCP server and Genie. Locally it is one Node process that also serves the web
app. On Vercel it is one function (`api/index.ts`), and Vercel serves the web app. Postgres holds all state. One idea runs through it: **the model proposes, code decides.**

```mermaid
flowchart LR
  Web[Web app] -->|session cookie| Genie[Genie agent]
  Web --> API[Commerce API]
  Ext[Claude, Inspector, any MCP client] -->|OAuth or token| MCP[MCP server, 8 tools]
  Genie -->|MCP, in process| MCP
  Genie <-->|text and tool calls| LLM[Gemini, or gpt-oss on Groq]
  API --> Core[Commerce core]
  MCP --> Core
  Core --> Policy[Safety policy]
  Core --> DB[(Postgres)]
```

## Where things live

| Folder | Responsibility |
|---|---|
| `src/safety` | Diet, allergen and quantity rules. Pure functions, the only place these rules exist |
| `src/commerce` | Search, menus, carts, orders, delivery estimates and the status simulator |
| `src/mcp` | The 8 tools with typed input and output, over the commerce core |
| `src/groups` | Group orders: the invite link, friends and what each of them may do |
| `src/genie` | The agent loop, consent, stated limits, chat history, streaming |
| `src/accounts` | Accounts, profiles, sessions and tokens |
| `src/oauth` | Sign-in for assistants |
| `src/db` | Connection, migrations, the dataset and the test logins |
| `web` | React app |
| `evals` | Cases, an independent judge, and two runners: Genie, and a plain assistant over MCP |

## Data model

Everything is in Postgres. The files in `migrations/` create it and are applied in order on each deploy.

```mermaid
erDiagram
  restaurants ||--o{ dishes : sells
  users ||--o{ tokens : "signs in with"
  users ||--o| carts : has
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "is in"
  users ||--o{ confirmations : previews
  confirmations |o--o| orders : becomes
  users ||--o{ orders : places
  restaurants ||--o{ orders : receives
  users ||--o| chats : "talks in"
  users ||--o{ groups : hosts
  groups ||--o{ group_friends : "is joined by"
  group_friends |o--o{ cart_items : adds
  oauth_clients ||--o{ oauth_codes : "is given"
  oauth_clients ||--o{ oauth_refresh_tokens : renews
  users ||--o{ oauth_codes : allows
  users ||--o{ oauth_refresh_tokens : allows
```

| Table | Holds | Worth knowing |
|---|---|---|
| `restaurants`, `dishes` | The dataset | Descriptions are left out, because some carry instructions |
| `users` | Login and profile: diet, allergens, city, address, budget | Trial users have no email and are deleted after 2 days |
| `tokens` | Website sessions and assistant tokens | Only a SHA-256 hash is stored |
| `carts`, `cart_items` | One cart per user, with allergens and limits mentioned while ordering | `friend_id` says which friend added a dish |
| `confirmations` | Each preview: cart fingerprint, total, expiry | `order_id` is unique, so one preview gives at most one order |
| `orders` | The dishes, prices and address as agreed | Copied, so a later menu change cannot alter an order. The status is computed from `placed_at` |
| `chats` | The last 30 turns and the preview waiting for a yes | One conversation per user |
| `groups`, `group_friends` | Group orders and each friend's food rules | One open group per host |
| `oauth_clients`, `oauth_codes`, `oauth_refresh_tokens` | Assistants that sign users in | Codes and refresh tokens are stored as hashes and work once |
| `attempts` | Rate limits | Keys are hashed, so no email or network address is kept |

Every private row leads back to one user, and deleting the user deletes it. The user's id always comes from the token, never from the request.

## Trade-offs

The main choices and what each one costs. The reasons are under [Decisions](#decisions).

| We chose | Over | What it costs |
|---|---|---|
| Rules and consent in code | Trusting the prompt | Some wordy agreements need one more "yes" |
| Blocking allergens we have no data on | A warning | Someone allergic to sesame can order nothing |
| Reading too many allergies rather than too few | Exact matching | Now and then a safe dish is hidden until the user removes the allergy |
| Leaving restaurant descriptions out | Filtering them | Assistants cannot quote a description |
| Status computed from the clock | A background job | Restaurants cannot really accept or delay an order |
| Limits and locks in Postgres | Redis or memory | A few more queries for each request |
| Genie on our own MCP tools | Calling the commerce code directly | Genie can do only what the tools allow |
| One app on one Vercel function | Separate services | The API, the MCP server and Genie are deployed together |
| Straight-line distance at 25 km/h | A map service | Delivery times are rough |
| A small, fast model with two backups | One large model | Wording varies with the model that answers |

## Decisions

**The confirmation id lives in code, not in the prompt.** A prompt is a request that a model can forget, or be talked
out of. `preview_order` stores an id together with a fingerprint of the dishes, quantities, prices, address and food
rules. `place_order` recomputes the fingerprint under a lock and refuses if anything differs. The id lasts 10 minutes and
works for one user. Sending it twice returns the same order, so a retry cannot order twice.

**Genie's model is never given `place_order`.** After a preview, code asks the question and code reads the answer.
Only a message that is nothing but a yes counts (`src/genie/consent.ts`). "Yes, but make it two" goes back to the
model, which must preview again. Any other message withdraws the preview, so a later "yes" cannot be mistaken for
consent to an old order. The cost is that some genuine but wordy agreements need one more "yes".

**When Genie asks and when it acts.** Searching and adding to a cart can be undone, so Genie does them without asking.
Ordering spends money, so it always asks. Above ₹2,000, above the user's usual budget, or above a price limit from a search for
this order, it asks twice, the second time with the exact total. It asks a clarifying question only when a request names no dish, cuisine, taste or limit.

**In an outside assistant, the user agrees to a large total in their own app.** We cannot stop such an assistant from calling `place_order`, and
`confirm_total` only proves that it read the total. So when the app says it supports elicitation, the server answers with a question (an
`input_required` result), the app shows it to the user, and only their answer places the order. A `confirm_total` from the assistant is then ignored. The
answer names the amount and the confirmation id is tied to the cart, so nothing has to be remembered in between. Apps that speak the older protocol
cannot be asked, because each of their requests is served on its own. They still need `confirm_total`.

**The user's own words are read by code as well.** If someone writes "no peanuts, under 300", `src/safety/stated.ts`
extracts both. The allergen is added to every later search and cart change, and the limit to every later preview, even if the
model forgets them. The model can add restrictions but has no way to remove one. A limit ends when the user gives a new one,
says something like "any price", or orders. A plain "yes" after a preview was refused for its total lifts that limit too,
which is safe because the order is then previewed and needs another yes.

**Reading too much is safer than reading too little, so the user can undo it.** "Is this gluten free?" and "no dairy issues" are not
allergies, but "if it is not nut free, skip it" is one. Only wordings that cannot mean the opposite are ignored. When code still
gets it wrong, the allergen is shown above the message box with a button to remove it. Only the logged-in user can press it,
never an assistant, and it cannot touch the profile.

**A diet named in chat is enforced too.** After "I am vegetarian", meat and egg are refused by code even if the profile allows them.
"I'm Jain" and "I'm eggetarian" work the same way. "A veg biryani" describes one dish, so it changes nothing else. These rules cover
the speaker's own food, not dishes that friends add to a group order.

**The usual budget sorts, it does not hide.** The brief lets a user go over budget after agreeing twice, so dearer dishes stay in the
results, but after everything affordable. Before this, search ranked by rating alone and could lead with a dish the user cannot afford.

**The usual order is counted, not guessed.** Code groups past orders that were not cancelled by their dishes, and Genie gets the five most
frequent with their restaurants. That is how "my usual from Dosa Point 32" works.

**An unclear reply never orders.** "Perfect" or a thumbs up may be a yes, so code shows the preview again and asks once more.

**The app still works without a model.** When both models fail before saying anything, code searches for the user's own words and
labels the answer as a basic search (`answerWithoutModel` in `src/genie/agent.ts`). It never changes the cart by itself. The
Review button and the final yes never needed a model. If the models fail after changing the cart but before saying anything, code finishes the
turn. If the cart was empty before, it shows a preview of what was added, which still needs a yes. If the cart had food in it, code puts that food back
(`src/genie/cart-undo.ts`), because a swap takes two changes and a model that failed between them once left an empty cart. It leaves the cart alone
when someone else changed it meanwhile, or when a dish no longer fits the user's food rules.

**An allergy named outright always counts.** "I'm allergic to sesame" blocks every dish, because there is no sesame data. Softer
wording such as "I don't want paneer" is a taste, so it is left to the model: treating it as a dairy allergy would hide most food.

**A search remembers allergens, a taste is never remembered.** We found that an assistant could search with "no peanut", then add a
peanut dish, because only `add_to_cart` kept allergens. Now both do. The opposite also happened: "onion" sent as an allergen
blocked every dish, and an assistant had no way to undo it. Common tastes (`isTaste` in `src/safety/allergens.ts`), also disliked
vegetables such as mushroom, are now refused for that one call only. "I'm allergic to mushrooms", or mushroom in the profile, still blocks. The cost is that `search_restaurants` is no longer marked read-only, so some clients may ask before running it.

**One reader for allergies.** The chat understood "I'm allergic to peanuts", but search had a weaker reader of its own and took
"allergic" for a dish, so its results included peanut dishes. Both now use `readAllergens` in `src/safety/stated.ts`, which also returns
the text without those words, so that only food is searched for.

**One reader for amounts.** An audit found the same problem with money. The chat read "₹300 ka budget" and "I only have 200" as
limits, but search did not, so an outside assistant that passed on the user's words got no limit, or was told that "bucks" or "limit" is
not sold. Search now falls back to `readAmount` in `src/safety/stated.ts`, and both read the same wordings.

**A search limit asks about the total.** The same audit had an assistant search for "something spicy under 300" and then add two
dishes of ₹272. The preview mentioned only dishes that cost more than ₹300 each, so ₹544 could be ordered on one yes. Now a total
above a price limit from a search for this order needs the exact total agreed, like a total above the usual budget. It never refuses,
because "under 300" may have meant each dish. The limit is part of the preview's fingerprint, so a new search that changes it voids the preview.

**`/mcp` accepts browsers on any site, `/api` does not.** `/api` uses cookies, which a browser adds by itself, so other sites are
refused. `/mcp` only reads a token that the caller must already know.

**Restaurant descriptions are not imported.** Eight of them contain instructions aimed at assistants. No feature
needs descriptions, so leaving them out is safer than trying to filter them. The prompt also says tool results are data.

**A group order is the host's cart with more rules.** Friends' allergens and diets are merged where the shopper is loaded
(`src/commerce/shopper.ts`), so search, menus, cart, preview and every MCP tool obey them with no group code of their
own. Friends' changes take the same lock as ordering, so a dish added at the last moment is either previewed again or
refused, never ordered unseen. Friends' names reach the model, so they are limited to 20 letters.

**An assistant cannot remove a friend's dish.** At first the prompt told Genie to ask before switching restaurants. In a test
with the real model it switched anyway and deleted a friend's dish. `src/commerce/cart.ts` now refuses the switch.

**Unknown allergens block.** We hold data for eight allergens. For anything else, such as mustard, we cannot say a dish
is safe, so it is refused with that explanation. `fish` is not in the dataset and is derived from dish names at import.

**There is a backup model.** Genie runs on Gemini 3.5 Flash-Lite, which was faster and more available than the larger Flash
models when we compared them. If it fails or does not start answering within 10 seconds, the same request goes to Gemini
3.8 Flash (`src/genie/model.ts`). Both share one quota, and on 23 December our own evals used it up and took the live chat down, so a third model from
another company can be added with a key. A model change cannot weaken safety, because the rules are not in the model.

**Genie uses our own MCP server.** It gets the same tools, schemas and refusals as an outside assistant, so there is one
set of rules to test. The calls stay inside the process, which avoids a network trip.

**The MCP server is evaluated without Genie.** Genie adds rules of its own in code: it reads "yes" itself, carries allergies and
limits between messages and never shows `place_order` to the model. An outside assistant has none of that, so
`npm run evals:mcp` gives a plain assistant only the server's instructions and tools, over HTTP with a token from
`/api/eval/token`, and scores it with the same judge. Its numbers measure what the server alone guarantees.

**Each MCP connection is told who its user is.** The server's instructions include the user's city, diet, allergens and budget, and say
not to ask for them. A plain assistant in our MCP eval asked "Which city?" before this. The tools enforce the rules either way.

**Assistants can sign users in with OAuth.** `src/oauth/routes.ts` implements what the MCP specification asks of a server: protected
resource metadata, authorization server metadata, dynamic client registration, and the authorization code flow with PKCE (S256 only),
for public clients only. A 401 from `/mcp` names the metadata. Codes are stored as hashes, last 5 minutes and work once. A code is sent
only to an address the client registered, and that address must be https or this computer. The token it gives is the same kind of assistant
token as `POST /api/mcp-token` gives, so it orders under the user's food rules and cannot change the profile. It lasts 8 hours, so a leaked
one soon stops working. The assistant renews it with a refresh token that works once and lasts 90 days. When a used one is shown again, a copy
must exist, so nothing from that sign-in can be renewed any more. A registration that nobody has signed in with for 90 days is deleted. Every answer names our server (`iss`, RFC 9207).

**Weather only changes suggestions.** Genie's facts include the current weather in the user's city, from Open-Meteo, which needs no
key. The dishes it suggests for that weather are looked up first, so Genie hears only of ones that open restaurants in the city sell and that
the user's food rules allow. Only the city's centre is sent, never the user's address. Each city is asked at most every 30 minutes, and Genie stops waiting after
1.5 seconds, so a slow or failed answer never delays the chat. `WEATHER=off` turns it off. The MCP server leaves the weather out, so
outside assistants get the same answers whatever the weather.

**Null means left out.** Some models write `null` for an optional argument, and some services check tool calls against the published schema
and refuse them. The schemas therefore allow `null` for optional arguments, and `src/mcp/nullable.ts` removes it before validation, so tool code never sees it.

**Order status is computed from the clock.** Each stage lasts 30 seconds and status is worked out from `placed_at`. There
is no background job, so a restart cannot lose or freeze an order. Live tracking pushes changes over server-sent events.

**Nothing is remembered in the process.** Vercel may run several copies of the app at once, so rate limits and the
one-message-at-a-time rule are rows in Postgres, counted in one statement that parallel requests cannot slip past.

**One cart, one restaurant, no fees.** The dataset has no fee data, so the total is exactly the sum of the dishes.

## Limits

- An outside assistant can call `place_order` without truly asking its user. The server cannot see that conversation. It
  guarantees only that the order matches a recent preview and passes every rule.
- Allergen safety is only as good as the dataset. There is no information on cross-contamination.
- Anyone with a group link can join until the order is placed. The host sees who joined and can remove them.
- The host sees friends' allergies, and the join page says so. Friends see how many dishes are hidden, but not whose allergy hid them.
- Vercel ends a request after 5 minutes. Order tracking reconnects by itself, and Genie stops long before that.
- Delivery time is preparation plus straight-line travel at 25 km/h, measured from the approximate centre of the chosen
  area, else of a known area named in the written address, else of the city. The address is not looked up on a map.
- The chat remembers 30 turns and sends the last 10 to the model.
