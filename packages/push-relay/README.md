# The push relay

It holds Apple's key and sends Tade's notifications, so nobody who runs Tade needs a key of their own. It runs on Cloudflare at `push.tade.sh`. `CONTRACT.md` says what it does and why.

## Set it up

About 15 minutes, once. Type the key in yourself: no agent should see it.

Have ready the `.p8` file from Apple and its key ID, the ten characters in the file's name.

**1. Sign in.** A browser opens. Press **Allow**.

```sh
cd ~/tade/packages/push-relay
pnpm wrangler login
```

**2. Deploy.** This also makes the address `push.tade.sh`. If it asks for an account, choose the one with `tade.sh`.

```sh
pnpm wrangler deploy
```

**3. Put in the three secrets.** For the first, type the line up to `<` and a space, then drag the `.p8` file into the window and press Return.

```sh
pnpm wrangler secret put APNS_KEY < 
pnpm wrangler secret put APNS_KEY_ID
openssl rand -base64 32 | pnpm wrangler secret put PASS_KEY
```

The second asks for the key ID. The third makes a random secret nobody has to know.

**4. Try it.** This asks Apple about a phone that does not exist. Nothing is sent to anybody.

```sh
curl -s https://push.tade.sh/relay/1/try
```

Success looks like this. `BadDeviceToken` is the right answer: Apple was reached, took the key, and said there is no such phone.

```json
{"ok":true,"works":true,"apple":{"live":"BadDeviceToken","test":"BadDeviceToken"},"why":"…"}
```

A new address can take a few minutes to answer. It can be asked once a minute.

**5. Get an email when it costs money.** On the free plan nothing can be charged, so skip this. Otherwise, in the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/billing):

1. **Manage Account** > **Billing** > **Billable Usage** > **Create budget alert**.
2. Threshold `10`, your email, **Save**.

It covers everything on the account, and it only tells you. Do not set a spending **limit** there: it would stop the Workers behind your other sites too.

**6. Turn floods away.** In the dashboard, open `tade.sh`, then **Security** > **Security rules** > **Create rule** > **Rate limiting rules**:

- When **URI Path** starts with `/relay/1/`
- More than `200` requests in `10 seconds` from one IP address
- **Block**

The free plan allows one such rule for a site. If `tade.sh` already uses it, leave it and skip this step.

## What the answer means

`live` is for TestFlight and the App Store, `test` for builds run from Xcode.

| It says | It means | Do |
|---|---|---|
| `BadDeviceToken` | It works | Nothing |
| `InvalidProviderToken` | The key and its ID do not belong together, or the key was revoked | Step 3 again |
| `BadEnvironmentKeyIdInToken` | That key is not for this one of Apple's two systems | If only `test` says it, phones work. See "A second key" |
| `TopicDisallowed` | The key is not for this app | Make a key for the whole team at Apple |
| `apple-away` | Cloudflare could not reach Apple | Try again. If it stays, tell an agent: the relay has to move to a small server |
| `apple-slow`, `apple-busy` | Apple did not answer, or is busy | Try again in a few minutes |
| `"code":"unready"` | A secret is missing, or the key is not a `.p8` file | Step 3 again |
| `"code":"soon"` | It was asked less than a minute ago | Wait a minute |

### A second key

Apple now makes keys for one system only. If yours is for **Production**, builds run from Xcode need another one, made for **Sandbox**:

```sh
pnpm wrangler secret put APNS_KEY_SANDBOX < 
pnpm wrangler secret put APNS_KEY_ID_SANDBOX
```

## Change the key

1. Make a new key at Apple.
2. Put in `APNS_KEY` and `APNS_KEY_ID` as in step 3. Each takes effect at once. Pushes sent between the two are refused by Apple and told to wait 15 minutes.
3. Try it (step 4).
4. Revoke the old key at Apple.

Phones notice nothing, and passes stay good.

**If `PASS_KEY` may have leaked**, run its line from step 3 again. Every pass ends at once, and each phone makes a new one when its app is opened.

## Switch it off

```sh
echo on | pnpm wrangler secret put RELAY_OFF
```

Every Tade is told to wait, and keeps its passes. On again:

```sh
pnpm wrangler secret delete RELAY_OFF
```

## See the totals, or block a Tade

Open **Durable Objects** in the dashboard, then `Gate`, then **Data Studio**, and give the name `gate`.

```sql
SELECT * FROM totals ORDER BY day;          -- pushes a day, by kind
SELECT * FROM loud;                         -- Tades that hit the ceiling
INSERT INTO blocked SELECT tade FROM loud WHERE tade = '…';
DELETE FROM blocked WHERE tade = '…';       -- unblock, within a minute
```

## What it can cost

**Free plan:** nothing. It stops at 100,000 requests a day, and notifications go on the next day at midnight UTC.

**Paid plan:** the relay stops itself at 200,000 pushes a day (`SENDS_A_DAY` in `wrangler.jsonc`; deploy after changing it). That many every day is about 6 million a month: inside what the plan includes for Workers, and about $0.75 for the database, if the account's other sites leave that room.

The stop counts pushes, not bad requests. A flood of those costs about $0.30 a million, plus computing time, which is what steps 5 and 6 are for.

## Change the code

Deploying is step 2. Secrets stay. `pnpm wrangler deploy --dry-run` builds it and uploads nothing. Wrangler is pinned in `package.json` and is not installed with Tade. The tests are `packages/push-relay/test`, and Apple is scripted in all of them.
