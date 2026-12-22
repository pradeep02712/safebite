import { Mark, type VegType } from "./marks.tsx";
import { dishImage } from "./menu.ts";

interface Item {
  name: string;
  veg_type?: VegType | undefined;
  quantity?: number;
  for?: string | undefined;
}

/** The picture of a dish. Its name is always beside it, so screen readers skip the picture. */
export const DishArt = ({ name }: { name: string }) => <img className="art" src={dishImage(name)} alt="" width="100" height="100" loading="lazy" decoding="async" fetchPriority="low" />;

/** One dish as it reads on a bill: its picture, its food mark, its name, and whose it is. */
export function DishName({ item, count = false, note }: { item: Item; count?: boolean; note?: string }) {
  const detail = note ?? (item.for && `for ${item.for}`);
  return (
    <span className="dish">
      <DishArt name={item.name} />
      <span>
        {count && `${item.quantity} × `}{item.name}{"\u00a0"}{item.veg_type && <Mark type={item.veg_type} />}
        {detail && <span className="small">{detail}</span>}
      </span>
    </span>
  );
}
