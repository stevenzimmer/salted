import {
  Body,
  Column,
  Container,
  Head,
  Html,
  Img,
  Preview,
  Row,
  Section,
  render,
} from "react-email";
import type { CSSProperties } from "react";
import { money, calendarDate } from "../lib/format";
import { reportInput, type MonthlyOwnerReport } from "../reporting/summary";

type Options = { preview: boolean; wordmark: string; photo?: string };
const count = (value: number) => value.toLocaleString("en-US");
const percent = (n: number, total: number) =>
  count(Math.round((n * 100) / total)) + "%";
const monthName = (date: string) =>
  calendarDate(date).toLocaleDateString("en-US", { month: "long" });
const dates = ({ start, end }: { start: string; end: string }) =>
  calendarDate(start).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  }) + (start === end ? "" : "–" + Number(end.slice(-2)));
const banner = "Design preview · Sample figures only";
const caveat =
  "Sales are before processing fees, disputes and bakery expenses.";
const basis =
  "Items and average order value reflect paid orders before refunds.";
function presentation(r: MonthlyOwnerReport) {
  const month = monthName(r.period.start);
  const year = r.period.month.slice(0, 4);
  const subject = `Salted Focaccia | ${month} ${year} bakery report`;
  const metrics = [
    [count(r.paidOrders), "Paid orders"],
    [count(r.items), "Items ordered"],
  ];
  if (r.average !== null) metrics.push([money(r.average), "Average order"]);
  const calculation =
    money(r.payments) +
    " in payments − " +
    money(r.refunds) +
    " in refunds" +
    (r.returned ? " + " + money(r.returned) + " in returned funds" : "") +
    " = " +
    money(r.net) +
    " in sales";
  let comparison = "";
  if (r.prior) {
    const delta = r.net - r.prior.net;
    comparison =
      (delta > 0 ? "+" : "") +
      money(delta) +
      (r.prior.net > 0
        ? " (" + (delta > 0 ? "+" : "") + percent(delta, r.prior.net) + ")"
        : "") +
      " vs. " +
      monthName(r.prior.month + "-01");
  }
  const b = r.pickups,
    tied = b.leaders.length > 1;
  const pickupLabel =
    count(b.dates) + " " + month + " pickup date" + (b.dates === 1 ? "" : "s");
  const leaders = new Intl.ListFormat("en-US").format(
    b.leaders.map((day) =>
      calendarDate(day).toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
      }),
    ),
  );
  const orders =
    count(b.maximum) +
    " of " +
    count(r.paidOrders) +
    " paid order" +
    (r.paidOrders === 1 ? "" : "s") +
    " (" +
    (r.paidOrders ? percent(b.maximum, r.paidOrders) : "") +
    ")";
  const pickupTitle = leaders
    ? tied
      ? `${leaders} tied for busiest.`
      : `${leaders} was the busiest.`
    : "";
  const pickupDetail = leaders
    ? tied
      ? `Customers chose each date for ${orders}.`
      : `Customers chose that date for ${orders}.`
    : b.outside
      ? "All paid orders were scheduled for pickup in another month."
      : "";
  const winners = r.products.filter((p) => p.units === r.products[0].units);
  const feature =
    winners.length > 1
      ? `${month}’s joint bestsellers`
      : `${month}’s bestseller`;
  const highlights = winners.map((p) => {
    const units = count(p.units);
    const share = percent(p.units, r.items);
    const summary = `Customers ordered ${units} across all sizes. That’s ${share} of all items.`;
    const best = p.bestSize;
    const size = best ? `The ${best.name} led with ${count(best.units)}.` : "";
    return { name: p.name, summary, size };
  });
  const rows = r.products
    .slice(0, 4)
    .map(({ name, units }) => ({ name, units }));
  if (r.products.length > 4)
    rows.push({
      name: "Other products",
      units: r.products.slice(4).reduce((n, p) => n + p.units, 0),
    });
  const insights = [];
  const { ga, search } = r.channels;
  if (!("reason" in ga))
    insights.push({
      source: "Google Analytics · " + dates(ga),
      numbers:
        count(ga.sessions) +
        " visits · " +
        count(ga.adds) +
        " add-to-bag actions",
    });
  if (!("reason" in search))
    insights.push({
      source: "Search Console · " + dates(search),
      numbers:
        count(search.impressions) +
        " Google Search impressions · " +
        count(search.clicks) +
        " clicks",
    });
  return {
    subject,
    preheader: `Your online sales, refunds and most popular bakes for ${month}.`,
    heading: "Bakery report",
    title: month + " " + year,
    net: money(r.net),
    comparison,
    metrics,
    calculation,
    empty: r.paidOrders ? "" : "No paid online orders this month",
    pickupLabel,
    pickupTitle,
    pickupDetail,
    feature,
    highlights,
    rows: rows.map((p) => ({
      ...p,
      share: percent(p.units, r.items),
      bar: Math.min(100, (p.units * 100) / rows[0].units) + "%",
    })),
    insights,
    web: "How people found Salted",
    window:
      "Online sales · " +
      dates(r.period) +
      ", " +
      year +
      " · Stripe balance postings, Pacific time",
  };
}
type View = ReturnType<typeof presentation>;
function plain(v: View, preview: boolean) {
  return [
    preview && banner,
    "Salted Focaccia",
    v.heading,
    v.title,
    "Net online sales " + v.net,
    v.comparison,
    ...v.metrics.map(([value, label]) => value + " " + label),
    v.empty,
    v.calculation,
    v.pickupLabel,
    v.pickupTitle,
    v.pickupDetail,
    v.rows.length > 0 && v.feature,
    ...v.highlights.flatMap((h) => [h.name, h.summary, h.size]),
    ...v.rows.map(
      (row) => row.name + " · " + count(row.units) + " units · " + row.share,
    ),
    v.rows.length > 0 && basis,
    v.insights.length > 0 && v.web,
    ...v.insights.flatMap((x) => [x.numbers, x.source]),
    v.window,
    caveat,
  ]
    .filter(Boolean)
    .join("\n");
}
const sans = "Arial, sans-serif";
const label: CSSProperties = {
  fontFamily: sans,
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "1.3px",
  textTransform: "uppercase",
  color: "#804625",
};
const inset = { padding: "24px 6%" };
const cream = "#faf3e7";
const title = {
  fontSize: 29,
  fontWeight: 400,
  lineHeight: 1.13,
  margin: "7px 0 9px",
};
const note = {
  fontFamily: sans,
  fontSize: 13,
  color: "#594b40",
  lineHeight: 1.5,
};
const rule = "1px solid #dbc5ae";
function MonthlyOwnerEmail({ v, options }: { v: View; options: Options }) {
  return (
    <Html lang="en">
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <Body
        style={{
          margin: 0,
          backgroundColor: "#e9e4da",
          color: "#292521",
          fontFamily: "Georgia, serif",
          fontSize: 16,
          lineHeight: 1.45,
        }}
      >
        <Preview>{v.preheader}</Preview>
        <Container
          style={{
            width: "100%",
            maxWidth: 620,
            backgroundColor: "#fffaf1",
            overflowWrap: "anywhere",
            wordBreak: "break-word",
          }}
        >
          {options.preview && (
            <Section
              style={{
                ...label,
                padding: 9,
                textAlign: "center",
                backgroundColor: "#d8daef",
                color: "#383448",
              }}
            >
              {banner}
            </Section>
          )}
          <Section
            style={{ ...inset, backgroundColor: cream, textAlign: "center" }}
          >
            <Row style={{ borderBottom: "3px double #b78a6d" }}>
              <Column style={{ width: "41%", paddingBottom: 17 }}>
                <Img
                  src={options.wordmark}
                  alt="Salted Focaccia"
                  width="154"
                  style={{ maxWidth: "94%", height: "auto" }}
                />
              </Column>
              <Column style={{ textAlign: "right", paddingBottom: 17 }}>
                <div style={label}>{v.heading}</div>
                <h1 style={{ ...title, fontSize: 22, margin: "2px 0" }}>
                  {v.title}
                </h1>
              </Column>
            </Row>
            <div style={{ ...label, marginTop: 25 }}>Net online sales</div>
            <div
              style={{
                fontSize: v.net.length > 8 ? 40 : 62,
                letterSpacing: "-2px",
                lineHeight: 1.2,
              }}
            >
              {v.net}
            </div>
            {v.comparison && (
              <div
                style={{
                  ...note,
                  fontSize: 15,
                  fontWeight: 700,
                  color: "#744021",
                }}
              >
                {v.comparison}
              </div>
            )}
            <Row
              style={{ borderTop: rule, marginTop: 20, tableLayout: "fixed" }}
            >
              {v.metrics.map(([value, name]) => (
                <Column
                  key={name}
                  style={{
                    verticalAlign: "top",
                    paddingTop: 13,
                    fontSize: 26,
                    lineHeight: 1.2,
                  }}
                >
                  {value}
                  <div style={note}>{name}</div>
                </Column>
              ))}
            </Row>
            {v.empty && <div style={{ marginTop: 12 }}>{v.empty}</div>}
          </Section>
          <Section
            style={{
              textAlign: "center",
              fontFamily: sans,
              padding: "14px 3%",
              fontSize: 14,
              backgroundColor: "#804625",
              color: "#fffaf1",
            }}
          >
            {v.calculation}
          </Section>
          <Section
            style={{ ...inset, textAlign: "center", borderBottom: rule }}
          >
            <div style={label}>{v.pickupLabel}</div>
            {v.pickupTitle && (
              <h2 style={{ ...title, fontSize: 23 }}>{v.pickupTitle}</h2>
            )}
            {v.pickupDetail && <div>{v.pickupDetail}</div>}
          </Section>
          {v.rows.length > 0 && (
            <Section style={inset}>
              <Row>
                {v.highlights.length === 1 && options.photo && (
                  <Column style={{ width: "36%", paddingRight: "4%" }}>
                    <Img
                      width="168"
                      alt=""
                      style={{
                        width: "100%",
                        maxWidth: 168,
                        height: "auto",
                        borderRadius: "110px 110px 5px 5px",
                      }}
                      src={options.photo}
                    />
                  </Column>
                )}
                <Column>
                  <div style={label}>{v.feature}</div>
                  {v.highlights.map((h, i) => (
                    <div key={i}>
                      <h2 style={title}>{h.name}</h2>
                      {h.summary} {h.size}
                    </div>
                  ))}
                </Column>
              </Row>
              <table
                aria-label="Items ordered by product"
                cellSpacing={0}
                width="100%"
                style={{
                  marginTop: 24,
                  tableLayout: "fixed",
                  borderCollapse: "collapse",
                }}
              >
                <colgroup>
                  <col style={{ width: "46%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "18%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      colSpan={2}
                      style={{ ...label, textAlign: "left" }}
                    >
                      Product
                    </th>
                    {["Units", "Share"].map((name) => (
                      <th
                        scope="col"
                        key={name}
                        style={{
                          ...label,
                          width: "18%",
                          letterSpacing: 0,
                          textAlign: "right",
                        }}
                      >
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {v.rows.map((row, i) => (
                    <tr key={i} style={{ borderBottom: rule }}>
                      <th
                        scope="row"
                        style={{
                          padding: "9px 6px 9px 0",
                          textAlign: "left",
                          fontWeight: 400,
                        }}
                      >
                        {row.name}
                      </th>
                      <td aria-hidden="true" style={{ width: "18%" }}>
                        <div
                          style={{
                            backgroundColor: "#9d643f",
                            width: row.bar,
                            height: 7,
                            borderRadius: 4,
                          }}
                        />
                      </td>
                      <td style={{ ...note, textAlign: "right" }}>
                        {count(row.units)}
                      </td>
                      <td style={{ ...note, textAlign: "right" }}>
                        {row.share}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ ...note, marginTop: 10 }}>{basis}</div>
            </Section>
          )}
          {v.insights.length > 0 && (
            <Section
              style={{ ...inset, backgroundColor: "#e6e6f5", color: "#302d41" }}
            >
              <h2 style={{ ...title, marginTop: 0 }}>{v.web}</h2>
              {v.insights.map((x) => (
                <div key={x.source} style={{ marginTop: 10 }}>
                  {x.numbers}
                  <div style={{ ...note, color: "#49475b" }}>{x.source}</div>
                </div>
              ))}
            </Section>
          )}
          <Section style={{ ...note, padding: "19px 5%", textAlign: "center" }}>
            {v.window}
            <br />
            {caveat}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
export async function renderMonthlyReport(
  report: MonthlyOwnerReport,
  options: Options,
) {
  const v = presentation(reportInput.parse(report));
  const html = await render(<MonthlyOwnerEmail v={v} options={options} />);
  if (Buffer.byteLength(html) >= 100000) throw Error("Report too large");
  return { subject: v.subject, html, text: plain(v, options.preview) };
}
