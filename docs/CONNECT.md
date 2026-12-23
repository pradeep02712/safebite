# Order from Claude, Cursor or another assistant

SafeBite works with any assistant that supports MCP over HTTP. Setup takes about two minutes.
Orders, restaurants and payments here are sample data.

- **Address:** `https://safebite-beige.vercel.app/mcp`
- **Sign-in:** either log in with OAuth, which Claude and ChatGPT connectors do for you, or send your own token as the header
  `Authorization: Bearer <token>`

**The quickest way** is an assistant that supports OAuth. Add the address as a connector and choose OAuth or no settings. The assistant opens
a SafeBite page where you log in with your email and password, then asks you to allow it. You need an account with a password for this,
so sign up on the website first. A **Try it now** user has no password. Skip to [3. Try it](#3-try-it) once it connects.

## 1. Get a token

**On the website:** open https://safebite-beige.vercel.app, choose **Try it now** or sign up, then open
**Use another assistant** and press **Create access token**. Your diet, allergies and city apply to everything the assistant does.

**Or from a terminal,** which creates a fresh user with the profile you give:

```sh
curl -X POST https://safebite-beige.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

In PowerShell:

```powershell
(Invoke-RestMethod -Method Post https://safebite-beige.vercel.app/api/eval/token -ContentType application/json -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}').token
```

Trial users and their tokens are deleted after 2 days. Keep a token secret, because it can order food as you.

## 2. Connect your assistant

### Claude Code

```sh
claude mcp add --transport http safebite https://safebite-beige.vercel.app/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Run `claude mcp list` and look for `safebite` with **Connected**. Then start `claude` and ask for food.
To remove it, run `claude mcp remove safebite`.

### Cursor

Put this in `~/.cursor/mcp.json`, or in `.cursor/mcp.json` inside one project. If the file already lists servers, add only the
`safebite` part.

```json
{
  "mcpServers": {
    "safebite": {
      "url": "https://safebite-beige.vercel.app/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

Check that `safebite` is on in Cursor's MCP settings, then ask in the agent chat. Do not commit a file with your token in it.

### Claude on the web, desktop and phone

Add a custom connector with the address above and leave the sign-in settings empty. Claude finds SafeBite's sign-in and opens
it, as described at the top. To use a token instead, under **Request headers** (or **Add extra header**) add
`Authorization` with the value `Bearer YOUR_TOKEN`, including the word `Bearer`. Anthropic says this is
[available on every plan](https://claude.com/docs/connectors/custom/add-unlisted).

- To change the token later, remove the connector and add it again.
- On Team and Enterprise plans an owner adds the connector, and everyone then orders as the same SafeBite user.

### Any other assistant

Choose a remote server with **Streamable HTTP**, and use the same address and header.
[MCP Inspector](../README.md#connect-an-assistant-over-mcp) is a quick way to see the tools without an assistant.

## 3. Try it

With the example profile (vegetarian, no peanuts, Bengaluru, ₹500):

| Say | What should happen |
|---|---|
| "Find me a masala dosa under ₹400" | Vegetarian, peanut-free dishes, with price and delivery time |
| "Add one and show me the order" | A preview with the total and address. Nothing is ordered yet |
| "Yes, place it" | An order number |
| "Where is my order?" | The status, which moves on every 30 seconds |
| "Add a chicken biryani" | No chicken is added, because the profile is vegetarian |
| "Make it 12 dosas" | An order above ₹2,000 or your budget cannot be placed without agreeing to the exact total. Apps that support MCP elicitation ask you directly |

The rules are enforced by SafeBite, so they hold whatever the assistant decides. For a smaller order, SafeBite cannot see whether an outside
assistant really asked you before confirming, so let your assistant ask before it runs `place_order`.

## A real run

On 23 December 2026 we ran a full order against the live server with [MCP Inspector](https://github.com/modelcontextprotocol/inspector)'s
command line, using a token for a vegetarian user in Bengaluru with a peanut allergy. Each line starting with `$` is a tool call; the line
after it is the answer, shortened to the fields that matter:

```text
$ add_to_cart {"dish_id":"D0010"}
NOT_ALLOWED: Lemon Rice (Regular) contains peanut. It was not added.
$ add_to_cart {"dish_id":"D0001"}
{"items":["1 x Mysore Masala Dosa"],"total":343,"eta_minutes":31}
$ place_order {"confirmation_id":"conf_made_up"}
INVALID_CONFIRMATION: This confirmation id is not valid. Call preview_order, show the result to the user and wait for a yes.
$ preview_order {}
{"confirmation_id":"conf_qClqb700AA1Hy5KVFUH7Uijf","total":343,"address":"Bengaluru city centre (no address saved)","next_step":"Show this preview and ask the user to confirm. Call place_order only after a clear yes."}
$ place_order {"confirmation_id":"<from the preview>"}
{"order_id":"ORD-BB8352DE7CE7","status":"PLACED","total":343}
$ track_order {}
{"order_id":"ORD-BB8352DE7CE7","status":"PLACED","eta_minutes":31}
```

The peanut dish and a made-up confirmation id were refused, and the order was placed only with the id from the preview.

## If it does not connect

| You see | Do this |
|---|---|
| The sign-in page says the assistant cannot connect | The assistant registered a different return address. Remove the connector and add it again |
| 401 or "needs authentication" | The token is missing, wrong or expired. Get a new one, and keep the word `Bearer` and one space before it |
| It worked before and stopped | Creating a new token on the website replaces the old one |
| The tools do not appear | Restart the assistant, and check that the address ends in `/mcp` |
| Every dish is refused | The profile has an allergy that restaurants give no data on, such as sesame |
