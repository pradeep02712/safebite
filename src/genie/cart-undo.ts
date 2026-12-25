import type pg from "pg";
import type { ToolReply } from "./tools.ts";
import { readCart, viewCart, withCart, type Cart } from "../commerce/cart.ts";
import { checkDish } from "../safety/policy.ts";

/** What is in a cart and whose it is, in a form that can be compared. `readCart` always sorts the same way. */
const contents = (cart: Cart): string => JSON.stringify(cart.items.map((i) => [i.dish_id, i.quantity, i.for ?? null]));

/**
 * Remembers the cart from before a turn, so a change the model left halfway can be taken back. Swapping a dish takes two
 * changes, and a model that failed between them left the user with an empty cart.
 */
export class CartUndo {
  #before: Cart | null = null;
  #after = "";
  #changed = false;
  /** Someone else, such as a friend or the user by hand, changed the cart during this turn. Then nothing is taken back. */
  #mixed = false;

  constructor(
    private readonly pool: pg.Pool,
    private readonly userId: string,
  ) {}

  get changed(): boolean {
    return this.#changed;
  }

  /** Makes one change for the model with `work`, which calls add_to_cart. */
  async record(work: () => Promise<ToolReply>): Promise<ToolReply> {
    const now = await viewCart(this.pool, this.userId);
    if (!this.#before) this.#before = now;
    else if (this.#changed && contents(now) !== this.#after) this.#mixed = true;
    const reply = await work();
    if (reply.ok) {
      this.#changed = true;
      this.#after = contents(reply.data as Cart);
    }
    return reply;
  }

  /**
   * Puts the user's own dishes back and returns the cart, or returns null and leaves it alone. It is left alone when it was
   * empty before, because what the model added is then worth showing, and when a dish no longer fits the user's food rules.
   */
  async restore(): Promise<Cart | null> {
    const before = this.#before;
    if (!before || !this.#changed || this.#mixed) return null;
    const own = before.items.filter((i) => !i.for);
    if (own.length === 0 || contents(before) === this.#after) return null;
    return withCart(this.pool, this.userId, async (db, shopper) => {
      if (contents(await readCart(db, shopper)) !== this.#after) return null;
      const { rows } = await db.query("select name, veg_type, jain_friendly, allergens from dishes where id = any($1)", [own.map((i) => i.dish_id)]);
      if (rows.some((dish) => checkDish(shopper, dish).length > 0)) return null;
      await db.query("delete from cart_items where user_id = $1 and friend_id is null", [this.userId]);
      await db.query("insert into cart_items (user_id, dish_id, quantity) select $1, * from unnest($2::text[], $3::int[])", [
        this.userId, own.map((i) => i.dish_id), own.map((i) => i.quantity),
      ]);
      return readCart(db, shopper);
    });
  }
}
