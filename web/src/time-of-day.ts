/** What people usually order at this hour. Every diet and city has dishes for each of these. */
export const suggestionFor = (hour: number): string =>
  hour >= 5 && hour < 11 ? "A light breakfast under ₹200"
  : hour >= 11 && hour < 16 ? "A mild lunch under ₹300"
  : hour >= 16 && hour < 19 ? "An evening snack under ₹200"
  : hour >= 19 && hour < 23 ? "Dinner under ₹350"
  : "Something quick under ₹300";
