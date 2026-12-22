import { Mark, type VegType } from "./marks.tsx";

interface Item {
  name: string;
  veg_type?: VegType | undefined;
  quantity?: number;
  for?: string | undefined;
}

/** One dish as it reads on a bill: its food mark, its name, and whose it is. */
export function DishName({ item, count = false, note }: { item: Item; count?: boolean; note?: string }) {
  const detail = note ?? (item.for && `for ${item.for}`);
  return (
    <span className="dish">
      {item.veg_type && <Mark type={item.veg_type} />}
      <span>{count && `${item.quantity} × `}{item.name}{detail && <span className="small">{detail}</span>}</span>
    </span>
  );
}
