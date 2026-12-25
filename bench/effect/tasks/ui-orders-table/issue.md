# Orders page

The shop owner wants to see the open orders at a glance. Please add `site/orders.html`, a static
page in the style of the other pages (same two stylesheets, linked the same way; the title is
"Orders | Brewkit"), with this content:

- a heading `h1` with `id="orders-heading"` reading "Orders";
- below it a `div` with the class `card`, `role="region"`, `aria-labelledby="orders-heading"` and
  `tabindex="0"` (the table can scroll sideways on a phone, and keyboard users need to reach it),
  holding one table;
- the table has the caption "Open orders" and one header row inside `thead` with four `th` cells
  that have `scope="col"`: Order, Customer, Total, Status. The Total header has the class `num`;
- the `tbody` has these four rows, in this order. The order number is a `th` with `scope="row"`,
  the other cells are `td`; the total cell has the class `num` (it right-aligns numbers); the status
  is shown as a `span` with the class `badge` plus one variant class that the stylesheet already
  defines, and the status word is the badge's text (colour alone says nothing):

  | Order | Customer        | Total      | Status   | Variant         |
  | ----- | --------------- | ---------- | -------- | --------------- |
  | #1042 | Mara Lindqvist  | €1,240.00  | Shipped  | `badge-success` |
  | #1043 | Okafor Roasters | €86.50     | Pending  | `badge-warning` |
  | #1044 | Pieter de Vries | €312.00    | Refunded | `badge-danger`  |
  | #1045 | Salma Haddad    | €18.90     | Pending  | `badge-warning` |

Every class used on the page has to exist in the site's stylesheets. Use only the custom properties
that `site/tokens.css` already defines and write no colour value (hex, `rgb()`, `hsl()` or a colour
name) in the page or in `site/base.css`; do not add custom properties.
