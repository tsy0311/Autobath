"""Build supabase/migrations/20261220141441_shopee_catalogue_sync_columns.sql from the Shopee seller export handoff.

Usage:
  python3 supabase/scripts/build_shopee_sync.py /path/to/claude-handoff/data/master-products.json

What the migration does (re-runnable, idempotent):
- Adds Shopee link/metric columns to products (original Shopee title kept in shopee_title).
- Links existing website products to their Shopee listing (only confident matches below).
- Copies Shopee seller stock to linked products (shared inventory). Website prices are NOT changed.
- Inserts Shopee products the website did not list yet, with Shopee price, stock, description,
  images and variants.
- Groups every product into the shared merchandising categories used on website, Instagram and Shopee.
"""
import json
import re
import sys
from pathlib import Path

SNAPSHOT = "2026-12-20"

# website product id -> Shopee item id (confident matches only)
LINKS = {
    1: "50900586751",   # Metal Sprayer
    2: "46750592791",   # Washing Brush Tool Set 3pcs
    3: "28293487959",   # Washing Glove
    4: "47900591878",   # Hand-Carry Box
    5: "55500581505",   # Multi-functional Clip
    6: "55850581498",   # Detail Brush 5pcs
    8: "52467756458",   # One Sided Towel (40x40 / 60x80)
    9: "29796004586",   # Two Sided Towel (40x40 / 60x80)
    10: "41876014198",  # Microfiber / interior one-sided towel (30x30 / 30x60)
    11: "49000596673",  # Fish-shaped horse hair brush
    13: "56550572416",  # Wax spatula
    14: "49500597442",  # Squeeze bottle 250ml
    16: "51018807399",  # Tyre brush
    17: "44900596520",  # JOYBOND clay
    18: "51000571656",  # AJIGE measuring cup
    20: "45000597029",  # MJJC 3.0 / V3 foam cannon
    21: "55800571844",  # Unicorn rim brush
    22: "49817325399",  # Pig hair brush
    23: "40576004579",  # Tear-off towel
    28: "57450586515",  # Car wash brush mop
    31: "45050591967",  # Foamer F15
    33: "52350576596",  # Folding storage box 36L
    34: "43926008926",  # PA bottle separator
}

BRUSHES = "Brushes, Mitts & Mops"
TOWELS = "Microfiber Towels"
CHEM = "Car Care Chemicals"
FOAM = "Foam Cannons & Sprayers"
BOTTLES = "Bottles & Application Tools"
VACUUM = "Vacuums"
WASHER = "Pressure Washers"
STORAGE = "Storage & Accessories"

CATEGORY_BY_ID = {
    **{i: BRUSHES for i in (2, 3, 6, 11, 12, 15, 16, 21, 22, 28, 29)},
    **{i: TOWELS for i in (8, 9, 10, 23)},
    17: CHEM,
    **{i: FOAM for i in (1, 7, 19, 20, 30, 31, 32)},
    **{i: BOTTLES for i in (13, 14, 18, 34)},
    **{i: VACUUM for i in (35, 36, 37)},
    **{i: WASHER for i in (24, 25, 26, 27)},
    **{i: STORAGE for i in (4, 5, 33)},
}

BRAND_FIX = {
    11: "Benzhi", 16: "Benzhi", 17: "JOYBOND", 19: "MJJC", 20: "MJJC", 21: "Benzhi",
    22: "Benzhi", 23: "Benzhi", 28: "Lutian", 31: "Lutian", 33: "Lutian",
    35: "Windstorm", 36: "Windstorm", 37: "Windstorm",
}

# Shopee item id -> (clean website name, brand, category)
NEW = {
    "41576013953": ("Detailing Spray Bottle 750ml", "An-Riddle", BOTTLES),
    "51650572392": ("Stainless Steel Dispensing Bottle 800ml", "Lutian", BOTTLES),
    "42287448922": ("D1 Peach Body Sealant 500ml 蜜桃封体", "An-Riddle", CHEM),
    "57223016332": ("R3 Glass Oil Film Removal Cream 120ml", "An-Riddle", CHEM),
    "51517899073": ("AUTOBATH GSF Gloss Shield Foam 500ml 高泡洗车液", "AUTOBATH", CHEM),
    "56867905349": ("AUTOBATH Protect Wax 500ml Spray Wax", "AUTOBATH", CHEM),
    "56022989907": ("P6 Foam Spray Bottle (Quick-Connect)", "An-Riddle", FOAM),
    "53973065009": ("P3 Foam Cannon 2-in-1", "An-Riddle", FOAM),
    "43737183595": ("Lutian 20L Vacuum (Display Unit)", "Lutian", VACUUM),
    "52972625966": ("Lutian 10L Wet/Dry Vacuum (Display Unit)", "Lutian", VACUUM),
    "50418817176": ("Wheelie Soft Bristle Wheel Brush", "Benzhi", BRUSHES),
    "49500607332": ("Multi-Function Horse Hair Interior Brush 内饰马毛刷", "Benzhi", BRUSHES),
    "56717301155": ("Nylon Tip Detailing Brush", "Benzhi", BRUSHES),
    "48218827544": ("Unicorn Wheel & Tyre Brush Set", "Benzhi", BRUSHES),
}


def q(v):
    if v is None:
        return "null"
    return "'" + str(v).replace("'", "''") + "'"


def first_int(text):
    m = re.search(r"\d+", text or "")
    return int(m.group()) if m else None


def rating(ps):
    try:
        return float(ps.get("rating") or "")
    except ValueError:
        return None


def images(p):
    return [i["url"] for i in p["images"] if i["field"] == "ps_item_cover_image" or i["field"].startswith("ps_item_image")]


def option_images(p):
    m = p["media_info"]
    out = {}
    for n in range(1, 30):
        name = m.get(f"et_title_option_{n}_for_variation_1")
        img = m.get(f"et_title_option_image_{n}_for_variation_1")
        if name and img:
            out[name.strip().lower()] = img
    return out


def shopee_cols(p):
    ps = p["public_snapshot"]
    r = rating(ps)
    return {
        "shopee_item_id": p["product_id"],
        "shopee_url": p["public_url"],
        "shopee_title": p["title"],
        "shopee_rating": r,
        "shopee_rating_count": first_int(ps.get("rating_count")) if r else None,
        "shopee_sold": first_int(ps.get("sold")),
        "shopee_synced_at": SNAPSHOT,
    }


def main(path):
    data = {p["product_id"]: p for p in json.loads(Path(path).read_text())}
    missing = set(data) - set(LINKS.values()) - set(NEW)
    assert not missing, f"Shopee products not handled: {missing}"

    out = [
        "-- Generated by supabase/scripts/build_shopee_sync.py from the Shopee seller export of " + SNAPSHOT + ".",
        "-- Links the website catalogue to Shopee listings, syncs stock, adds missing Shopee products.",
        "-- Website prices are left as they are.",
        "begin;",
        "alter table public.products",
        "  add column if not exists shopee_item_id text unique,",
        "  add column if not exists shopee_title text,",
        "  add column if not exists shopee_rating numeric(2,1),",
        "  add column if not exists shopee_rating_count int,",
        "  add column if not exists shopee_sold int,",
        "  add column if not exists shopee_synced_at date;",
        "",
        "-- categories shared with Instagram highlights and Shopee shop sections",
    ]
    for cat in (BRUSHES, TOWELS, CHEM, FOAM, BOTTLES, VACUUM, WASHER, STORAGE):
        ids = ", ".join(str(i) for i, c in CATEGORY_BY_ID.items() if c == cat)
        out.append(f"update public.products set category = {q(cat)} where id in ({ids});")
    for i, brand in BRAND_FIX.items():
        out.append(f"update public.products set brand = {q(brand)} where id = {i};")

    out.append("\n-- link existing products to their Shopee listing and copy Shopee stock")
    for wid, sid in LINKS.items():
        p = data[sid]
        cols = shopee_cols(p)
        sets = ", ".join(f"{k} = {q(v)}" for k, v in cols.items())
        out.append(
            f"update public.products set {sets}, stock = {int(p['seller_stock_total'])}, "
            f"category = {q(CATEGORY_BY_ID[wid])} where id = {wid};"
        )

    out.append("\n-- Shopee products not yet on the website")
    for sid, (name, brand, cat) in NEW.items():
        p = data[sid]
        cols = shopee_cols(p)
        imgs = images(p)
        base = float(p["seller_price_min_myr"])
        desc = p["basic_info"]["et_title_product_description"].strip()
        fields = {
            "name": name, "description": desc, "price": f"{base:.2f}", "image_url": imgs[0] if imgs else None,
            "category": cat, "brand": brand, "stock": int(p["seller_stock_total"]), **cols,
        }
        keys = ", ".join(fields)
        vals = ", ".join(q(v) for v in fields.values())
        out.append(f"insert into public.products ({keys}) select {vals}")
        out.append(f"  where not exists (select 1 from public.products where shopee_item_id = {q(sid)});")
        pid = f"(select id from public.products where shopee_item_id = {q(sid)})"
        out.append(f"delete from public.product_images where product_id = {pid};")
        for n, url in enumerate(imgs):
            out.append(
                f"insert into public.product_images (product_id, image_url, alt_text, sort_order, is_primary) "
                f"values ({pid}, {q(url)}, {q(name)}, {n}, {'true' if n == 0 else 'false'});"
            )
        models = [m for m in p["sales_models"] if m["et_title_variation_name"].strip()]
        out.append(f"delete from public.product_colors where product_id = {pid};")
        opt_imgs = option_images(p)
        for n, m in enumerate(models):
            vname = m["et_title_variation_name"].strip()
            stock = int(m["et_title_variation_stock"] or 0)
            adj = float(m["et_title_variation_price"]) - base
            out.append(
                "insert into public.product_colors (product_id, color_name, color_image_url, price_adjustment, stock, is_available, sort_order) "
                f"values ({pid}, {q(vname)}, {q(opt_imgs.get(vname.lower()))}, {adj:.2f}, {stock}, {'true' if stock > 0 else 'false'}, {n});"
            )
    out.append("commit;")
    target = Path(__file__).resolve().parents[1] / "migrations" / "20261220141441_shopee_catalogue_sync_columns.sql"
    target.write_text("\n".join(out) + "\n")
    print(f"wrote {target} ({len(LINKS)} linked, {len(NEW)} new)")


if __name__ == "__main__":
    main(sys.argv[1])
