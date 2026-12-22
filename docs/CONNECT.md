# Order from Claude, Cursor or another assistant

SafeBite works with any assistant that supports MCP over HTTP and can send a bearer token.
Setup takes about two minutes. Orders, restaurants and payments here are sample data.

- **Address:** `https://safebite-beige.vercel.app/mcp`
- **Sign-in:** your own token, sent as the header `Authorization: Bearer <token>`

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

Add a custom connector with the address above, choose no sign-in, and under **Request headers** (or **Add extra header**) add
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
| "Make it 12 dosas" | An order above ₹2,000 or your budget cannot be placed without the exact total |

The rules are enforced by SafeBite, so they hold whatever the assistant decides. What SafeBite cannot see is whether an outside
assistant really asked you before confirming, so let your assistant ask before it runs `place_order`.

## If it does not connect

| You see | Do this |
|---|---|
| 401 or "needs authentication" | The token is missing, wrong or expired. Get a new one, and keep the word `Bearer` and one space before it |
| It worked before and stopped | Creating a new token on the website replaces the old one |
| The tools do not appear | Restart the assistant, and check that the address ends in `/mcp` |
| Every dish is refused | The profile has an allergy that restaurants give no data on, such as sesame |
