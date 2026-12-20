# AUTOBATH Instagram plan: content, ads and insights that sell on Shopee

Prepared 2026-12-20 for @autobath_my. Every product link points to the Shopee
listing (`https://shopee.com.my/product/165515282/<item_id>`), because Shopee is
where people already buy from AUTOBATH.

Sources: public @autobath_my profile and the last 12 reels (vidIQ, 2026-12-20).
Shopee seller export from 2026-12-20 (`claude-handoff/data/master-products.json`).
Outlier reels in car care, Sep–Dec 2026, Malaysia and global (vidIQ outlier search).

---

## 1. Audit: what the account data says

Profile: 352 followers, 39 posts. The bio says "AUTOBATH YOUR SPECIALIST CAR WASH
PARTNER" and the only link is autobath.co. **The profile does not mention Shopee,
products or Kajang.**

Median plays across the last 12 reels: about 1.2K.

| Outlier | Reel | Plays | Likes | Length | What it was |
|---|---|---|---|---|---|
| 4.3x | DavIgqTv-O6 | 5.1K | 30 | 18s | Detailing training course, "Limited Slots" |
| 3.6x | DSXtOmAknQQ | 4.3K | 86 | 16s | Chinese caption, humour ("我会一直等等等…") |
| 1.6x | DV2uQPWALxM | 1.9K | 40 | 59s | Chinese caption, self-wash meetup with @grcross33 |
| 1.5x | DfwnMZEzIXW | 1.8K | 16 | 58s | **Only product reel**: ARD R3 oil film remover |
| 1.4x | DZ9SYnGPOay | 1.7K | 39 | 82s | Honda Civic collab with @grcross33 |
| 1.4x | DU0_K1Rkvxa | 1.7K | 33 | 39s | CNY greeting |
| 0.6x | DSZ-Rguj77c | 756 | 9 | 19s | — |
| 0.5x | DTdAox7j-yn | 553 | 9 | 16s | — |
| 0.4x | DYB36KNPRIj | 468 | 10 | 20s | Paint correction + Gyeon coating |
| 0.4x | DXjC9TcDw6s | 438 | 6 | 72s | "300k km car, what can we do" |
| 0.4x | DXjC4Frj8Qu | 428 | 9 | 15s | Bike detailing |
| 0.3x | DXjCxzwjyZf | 305 | 4 | 13s | Bezza interior |

### Findings

Confidence is low to medium: n=12, and public data has no hold@3s, sends or follows.

1. **Chinese-language and community posts beat English before/after clips.** The
   two Chinese-caption reels and the @grcross33 collabs average 2.6x. The four
   plain before/after service clips average 0.4x. n=4 vs n=4.
2. **An offer with a limit travels.** The training reel ("Limited Slots") is the
   top post. People share a concrete thing they can act on.
3. **Product content is untested, not failed.** One product reel (R3) did 1.5x.
   No other reel shows a product you sell, even though Shopee is where the money is.
4. **Before/after of a customer car is the weakest format here.** It shows *your*
   skill, but the viewer cannot buy it from a phone. Stop leading with it.
5. **The outlier pool for Malaysia says the same thing.** These Malaysian sellers
   all ran problem → product → demo → "buy here" in the viewer's language:
   - @gcwofficialstore, glass coating in Bahasa: 146K views, 362x their median, 4.6K followers.
   - @user9672542450718, interior wipes in Bahasa: 736K, 264x.
   - @ahuachia, windshield fluid in Mandarin: 575K, 68x.
   - @_devnull, POV foam cannon: 660K, 1,234x.

   Wheel brush demos (@originalvikingcarcare, 75x) and foam POV (@desertratdetailing,
   84x) are the strongest global formats for what AUTOBATH stocks.

**STOP:** English-only before/after of customer cars as the main feed content.

**DO MORE:**
- Hand-held POV demos of products you sell on Shopee, 20–30s, filmed in the shop.
- A spoken Chinese or Bahasa line, with captions in the other two languages.
- "Comment KEYWORD" to get the Shopee link by DM.

### Get the real insights (one-time setup)

Public data cannot show hold@3s, sends, follows or the non-follower share. Two
connections fix that:

1. **Connect @autobath_my to vidIQ** (`vidiq_social_account_connect`, Instagram).
   This unlocks per-post reach, watch time, saves, shares and follows.
   `/ig-audit` can then rank by sends per reach instead of plays.
2. **Authorize the Adspirer plugin** (`/mcp` → adspirer, then link Meta Ads).
   This lets Claude read and build Meta ad campaigns directly.

The account must be a Professional (Business or Creator) account linked to a
Facebook Page for both to work.

---

## 2. Profile fixes (do these first, 10 minutes)

Visitors arrive from one reel and decide in three seconds. Right now nothing on
the profile tells them they can buy.

**Name field** (30 chars, searchable). Pick one:
- `AUTOBATH | Car Detailing Tools`
- `AUTOBATH | Car Wash Supplies MY`
- `AUTOBATH Detailing & Shopee`

**Bio** (150 chars):
```
Car detailing tools we use daily in our Kajang shop 🇲🇾
Brushes · towels · foam · own-brand wax
Shop on Shopee ⬇️ | 洗车用品 | Alat cuci kereta
```

**Link:** one door, to the Shopee shop `https://shopee.com.my/autobath_my`.
If you also want the booking page, use a two-button link page (Shopee first,
booking second). Do not add more than two.

**Pin these three:**
1. The R3 oil film reel (DfwnMZEzIXW), as proof that products sell.
2. The first new product reel from the calendar below.
3. The training reel (DavIgqTv-O6), which explains who you are.

**Highlights** (named for buyer questions): `Shop`, `Brushes`, `Towels`,
`Foam & Wash`, `How to use`, `Reviews`. Put real Shopee ratings in `Reviews` as
screenshots only. Do not write or invent any.

---

## 3. Two-week content calendar (posts 7:30pm MYT)

Week 1 is ready to film: scripts in Mandarin and Bahasa, shot lists, captions,
stories and the rendered carousel are in `instagram/week-01/`.

All picks are in stock (Shopee seller stock, 2026-12-20). Hooks were scored with
`ig-reel/hookscore.py`. **Do not post anything for items with 0–2 units until
you restock them.**

| Day | Format | Type | Product (Shopee id) | Hook (score) |
|---|---|---|---|---|
| Tue W1 | Reel 25s | Teach | Unicorn brush set 3pcs `48218827544` (129 in stock, 21 sold, 5.0★) | "Sponge on rims? Wrong way. Right way: three brushes." (61) |
| Thu W1 | Reel 20s | Proof | Double-sided plush towel `29796004586` (128 in stock, 12 sold, 5.0★) | "Five towels? That's why you get water marks." (83, replaces the earlier 75 hook). Film a real full dry to back the hook up. |
| Sat W1 | Carousel 6 slides | Teach | Brush guide: Unicorn rim `55800571844`, nylon tip `56717301155`, horse hair `49000596673`, wheelie `50418817176` | Cover: "Which brush for which part of your car" |
| Tue W2 | Reel 20s | Proof | Unicorn rim brush `55800571844` (56 in stock, 44 sold, 8 ratings 5.0★) | "44 sold, 8 reviews, all 5 stars. This is the wheel brush I'd keep." (51) |
| Thu W2 | Reel 25s | Teach | AUTOBATH GSF foam shampoo `51517899073` (own brand, 15 in stock) | Film a real dwell test first, then: "I timed our foam shampoo on a black car. Here's the number." |
| Sat W2 | Reel 20s | Proof | Benzhi tear-off towel 24pcs `40576004579` (132 in stock, 18 sold) | "18 packs sold. Why I tear a fresh towel for every car screen." (52) |
| Daily | Stories | Offer | Rotate the item of the day, with a Shopee link sticker | Poll: "Sponge or brush for your rims?" |

Hold until restocked, then post:
- R3 oil film remover `57223016332` (2 left). Monsoon season is now, and it is
  the only proven product reel.
- Foam cannons: P6 `56022989907`, p3 `53973065009`, F15 `45050591967` (1 left
  each), and the metal sprayer `50900586751` (0 left, 7 sold). Foam POV is the
  strongest global format, so restock one cannon before running it.

### Language rule
Speak one language on camera, Mandarin or Bahasa, and alternate each post. Burn
in captions in English. In the caption, line 1 is in the spoken language, then
the same line in the other two.

### Reel script 1, timed (26s, beats.py clean)

```
0:00  ON SCREEN: SPONGE ON RIMS ❌      SAY: Sponge on rims? Wrong way.
0:01  ON SCREEN: 3 BRUSHES ✅           SAY: Right way: three brushes.
0:03  close-up grit on sponge           SAY: A sponge drags grit across your rims.
0:06  big Unicorn into barrel           SAY: Big Unicorn brush goes deep in the barrel.
0:09  behind spokes                     SAY: Behind the spokes, where mitts never reach.
0:12  small Unicorn on lug nuts         SAY: Small Unicorn brush for the lug nuts.
0:14  tyre brush on tyre wall           SAY: Tyre brush last, so tyre dirt stays off the rim.
0:17  rinse, slow-mo                    SAY: Rinse. No grit. No swirls.
0:19  3 brushes laid out                SAY: All three come in the Unicorn set.
0:22  text: COMMENT "WHEEL"             SAY: Comment WHEEL and I'll send the Shopee link.
0:25  hold on 3 brushes                 SAY: Three brushes. Right way.   (loops to hook)
```

Motion in frame 1: the sponge is already moving on the rim. No static face.

### Captions (Job A: the reel carries the hook, so the caption is the ask)

**Reel 1, Unicorn set**
```
Comment WHEEL and we'll DM you the Shopee link for the Unicorn 3-brush set.

Big brush for the rim barrel, small brush for lug nuts, tyre brush last so
tyre dirt never touches the rim face. This is the wheel brush set we use in
the shop every day.

轮毂刷三件套 · Set berus rim 3 batang

#cardetailingmalaysia #wheelcleaning #carwashmalaysia
```

**Reel 2, double-sided towel**
```
Comment TOWEL and we'll DM you the Shopee link.

Thick double-sided plush soaks up water fast and leaves fewer water marks.
Dry with one side, flip for the last streaks. Wash it cold, no softener.

双面吸水毛巾 · Tuala microfiber dua muka

#cardetailingmalaysia #microfibertowel #carwashmalaysia
```

**Reel 4, Unicorn rim brush proof**
```
Comment WHEEL for the Shopee link.

44 sold on our Shopee, 8 ratings, every one 5 stars. Soft, dense bristles
reach deep into the rim barrel and between the spokes.

独角兽轮毂刷 · Berus rim Unicorn

#wheelbrush #cardetailingmalaysia #autobath
```

Rules for every caption:
- No URL in the caption, because captions are not clickable.
- One ask per caption.
- Five hashtags at most.
- The non-halal pig/boar hair brushes (`46750592791`, `49817325399`) must say
  "pig hair / non-halal" in both the reel text and the caption.

### Keyword DM reply (send the link first, no gate)

Set this up as an Instagram auto-reply (Professional dashboard → Automations,
or ManyChat):

```
Here you go: https://shopee.com.my/product/165515282/48218827544
Big brush for the barrel, small one for lug nuts, tyre brush last.
What car are you washing this weekend?
```

| Keyword | Link |
|---|---|
| WHEEL | `/48218827544` |
| TOWEL | `/29796004586` |
| FOAM | `/51517899073` |
| SCREEN | `/40576004579` |
| BRUSH | `/55800571844`, `/50418817176`, `/56717301155`, `/49000596673` |

### Engagement round (20 min/day, before posting)

| Group | Accounts | How |
|---|---|---|
| Reach | @gcwofficialstore, @daniqdetailing, @_devnull, @shineupdetail_, @detaildemontools | Comment early with one useful tip. No links. |
| Peers | @grcross33 (already a collaborator), plus 2 Klang Valley detailers | Pitch a monthly collab reel. |
| Buyers | Car clubs in Kajang, Cheras and Bangi, and self-wash groups | Comment for weeks before any DM. Never pitch in a comment. |

---

## 4. Ads plan

Everything here is drafted, not live. Turning it on needs your own Meta Ads and
Shopee Ads accounts.

### Meta (Instagram) ads: boost winners, never cold posts
1. Run the organic calendar for 7 days.
2. Boost the reel with the highest **shares + saves per play**, not the most plays.
3. Setup:
   - Objective: Traffic.
   - Destination: the Shopee product URL with a UTM tag, for example
     `?utm_source=instagram&utm_campaign=wheel`.
   - Audience: Malaysia, age 21–50, interests car detailing, car wash and auto parts.
   - Placements: Instagram Reels and Stories only.
   - Languages: one ad set in Chinese, one in Malay.
4. Budget test: RM15/day for 5 days per ad set (RM150 total for 2 sets).
   - Keep the set if cost per Shopee visit is under RM0.60 and Shopee orders move that week.
   - Kill it otherwise.
5. Retarget anyone who watched 50% of any product reel with a carousel of the
   top 4 in-stock items.

### Shopee Ads (in Seller Centre → Marketing Centre)
- **Search Ads**, keyword bids on: `wheel brush`, `berus rim`, `轮毂刷`,
  `microfiber towel`, `tuala kereta`, `foam shampoo`. Start at RM10/day.
- **Shop Ads** on the brand terms `autobath`, `an-riddle` and `benzhi`.
- **Follow Prize voucher**: RM3 off a RM30 minimum. It converts Instagram
  followers into Shopee shop followers.
- **Bundle Deal**: Unicorn set + double-sided towel. Bundles lift the order
  value of small-ticket brush buyers.

### Measure weekly (every Monday, 15 min)
Keep one row per week in a sheet:

| Column | Where it comes from |
|---|---|
| IG reel plays, shares, saves, follows | vidIQ once connected |
| Keyword comments received | Instagram |
| DM link clicks | Shopee link UTM / Shopee traffic source |
| Shopee visits from social | Shopee Business Insights → Traffic |
| Orders and revenue per featured product | Shopee Business Insights → Products |

Rerun `/ig-audit` every 2 weeks with the connected insights. Drop the format
with the lowest sends per reach.

---

## 5. How each installed Instagram skill helps AUTOBATH

| Skill | What it does for this shop |
|---|---|
| `/ig-audit` | Ranks your reels by outlier multiple and sends. This doc's section 1. Best with vidIQ connected. |
| `/ig-plan` | Builds each week's calendar and engagement list (section 3). Run it every Monday. |
| `/ig-viral` | Pulls current outlier car-care reels into a swipe file, so plans copy formats that work now. |
| `/ig-reel` | Writes hooks and scripts, scores hooks (`hookscore.py`) and times scripts (`beats.py`). |
| `/ig-caption` | Writes and lints captions: one ask, ≤5 hashtags, search phrases in the text. |
| `/ig-carousel` | Writes the brush-guide carousel slides. |
| `/ig-story` | Writes daily story sequences: poll → demo → link sticker. |
| `/ig-profile` | Scores the profile out of 100 and rewrites the name, bio, pins and highlights (section 2). |
| `/ig-comment` | Writes the daily comments for the engagement round. |
| `/ig-dm` | Writes keyword-delivery DMs and collab pitches, such as for @grcross33. |
| `/ig-reply` | Answers comments on your own posts in the first hour, which keeps reach going. |
| `/ig-repurpose` | Turns one shoot into a reel, a carousel, stories and a Shopee product video. |
| `/ig-human` | Removes AI-sounding phrasing from anything before you post it. |

Shopee lets you add a product video to each listing. Upload the same 20–30s
reels there. This is free and lifts listing conversion.
