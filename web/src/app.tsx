import type { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { Crossing } from "./crossing.tsx";
import { explain } from "./errors.ts";
import {
  D, ONE, Side, Status, auctionPays, cost, formatAmount, isAddress, now as clock, open, other, parseAmount, reader, send, sleep,
  type Desk, type Outcome,
} from "./midfix.ts";
import { Track } from "./track.tsx";
import { useDesk, useNow, type DeskState, type Labelled } from "./use-desk.ts";
import { balances, createAccount, deployment, savedAccount, type Role } from "./wallet.ts";

export const unit = (side: Side) => (side === Side.Eur ? "EUR" : "USD");
const money = (n: bigint, side: Side, up = false) => `${formatAmount(n, 2, up)} ${unit(side)}`;
const rate = (price: bigint) => (Number(price) / Number(D)).toFixed(4);
const at = (label: number) => new Date(label * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const explorer = (kind: "tx" | "contract" | "account", id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;

interface Entry { text: string; hash?: string }
type Run = (name: string, work: () => Promise<Entry | void>) => Promise<boolean>;

export function App() {
  const { state, offline, refresh } = useDesk();
  const now = useNow();
  const [keys, setKeys] = useState<Partial<Record<Role, Keypair>>>(() => ({ you: savedAccount("you"), other: savedAccount("other") }));
  const [holds, setHolds] = useState<Record<Side, bigint>>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [log, setLog] = useState<Entry[]>([]);
  const note = useCallback((e: Entry) => setLog((l) => [e, ...l].slice(0, 12)), []);

  const refreshAll = useCallback(async () => {
    await refresh();
    if (keys.you) await balances(keys.you.publicKey()).then(setHolds).catch(() => {});
  }, [refresh, keys.you]);
  useEffect(() => { void refreshAll(); }, [refreshAll]);

  const run: Run = useCallback(async (name, work) => {
    setBusy(name);
    setError(undefined);
    try {
      const entry = await work();
      if (entry) note(entry);
      return true;
    } catch (e) {
      setError(explain(e));
      return false;
    } finally {
      setBusy(undefined);
      await refreshAll();
    }
  }, [note, refreshAll]);

  const account = useCallback(async (role: Role) => {
    if (keys[role]) return keys[role];
    const key = await createAccount(role, (text) => setBusy(role === "you" ? text : `${text} for the other business`));
    setKeys((k) => ({ ...k, [role]: key }));
    return key;
  }, [keys]);

  const place = async (role: Role, side: Side, want: bigint, maxPay: bigint | undefined, to?: string) =>
    run("Sending the order", async () => {
      const key = await account(role);
      setBusy("Sending the order");
      const me = key.publicKey();
      const desk = await open<Desk>(deployment.desk, key);
      const max_pay = maxPay ?? withMargin((await desk.quote({ side, want })).result.unwrap().least_max_pay);
      const { result, hash } = await send(await desk.place({ owner: me, to: to ?? me, side, want, max_pay }));
      const [label] = result.unwrap();
      return { text: `${role === "you" ? "You" : "The other business"} ordered ${money(want, side)} in the ${at(Number(label))} batch`, hash };
    });

  const mine = (b: Labelled) => b.orders.some((o) => o.owner === keys.you?.publicKey());
  const openLabel = state && Number((BigInt(Math.floor(now)) + state.config.lead) / state.config.period + 1n) * Number(state.config.period);
  const unfinished = (b: Labelled) => b.status < Status.Done || b.orders.some((o) => !o.want_sent || !o.refund_sent);
  // Follow the visitor's oldest unfinished batch until it is paid out, then keep showing the newest one for a while.
  const own = state?.batches.findLast((b) => mine(b) && unfinished(b)) ?? state?.batches.find(mine);
  const showOwn = own && (unfinished(own) || now < own.label + 600);
  const shown = showOwn ? own : state?.batches.find((b) => b.label === openLabel);

  useAutopilot(shown, state, keys.you, note, refreshAll);

  return (
    <>
      <header>
        <a className="name" href="https://github.com/RxSinghETH/stellar">Midfix</a>
        <p className="feed">
          {state?.quote ? <>1 euro = <b>{rate(state.quote.price)}</b> dollars, published {at(Number(state.quote.price_time))}</> : "Reading the price"}
        </p>
        <p className="net">Stellar testnet. Test money only.</p>
      </header>
      <main>
        <section className="intro">
          <h1>Convert euro and dollar stablecoins at the middle price</h1>
          <p>
            Say what must arrive and the most you will pay. Every five minutes, orders settle together at one published
            price. Businesses going opposite ways trade with each other, and a funded reserve covers the rest.
          </p>
        </section>

        {offline && <p className="notice" role="status">Stellar testnet is not answering. Retrying every few seconds.</p>}

        <div className="work">
          <OrderForm state={state} busy={busy} holds={holds} error={error} hasAccount={Boolean(keys.you)}
            onPlace={(side, want, max, to) => place("you", side, want, max, to)} />
          <section className="stage" aria-label="Batch">
            {state && openLabel ? (
              <Stage batch={shown} openLabel={openLabel} state={state} now={now} you={keys.you?.publicKey()} busy={busy}
                onOpposite={(side, want) => place("other", side, want, undefined)}
                onFill={(b) => run("Filling the gap", async () => {
                  const key = await account("other");
                  setBusy("Filling the gap");
                  const desk = await open<Desk>(deployment.desk, key);
                  const { result, hash } = await send(await desk.fill({ filler: key.publicKey(), label: BigInt(b.label), min_receive: 0n }));
                  return { text: `The other business delivered ${money(b.remainder, b.short)} for ${money(result.unwrap(), other(b.short))}`, hash };
                })} />
            ) : <div className="skeleton" aria-label="Loading the desk" />}
          </section>
        </div>

        {log.length > 0 && (
          <section className="log">
            <h2>What happened</h2>
            <ol>{log.map((e, i) => <li key={log.length - i}>{e.text}{e.hash && <> <a href={explorer("tx", e.hash)}>transaction</a></>}</li>)}</ol>
          </section>
        )}
        {state && <History batches={state.batches} />}
        <About state={state} />
      </main>
    </>
  );
}

/** Half a percent of room, so a small price move does not push the order out. */
const withMargin = (least: bigint) => least + least / 200n;

function OrderForm({ state, busy, holds, error, hasAccount, onPlace }: {
  state?: DeskState; busy?: string; holds?: Record<Side, bigint>; error?: string; hasAccount: boolean;
  onPlace: (side: Side, want: bigint, max: bigint, to?: string) => Promise<boolean>;
}) {
  const [side, setSide] = useState<Side>(Side.Eur);
  const [want, setWant] = useState("10,000");
  const [max, setMax] = useState<string>();
  const [to, setTo] = useState("");

  const pay = other(side);
  const units = parseAmount(want);
  const price = state?.quote?.price;
  const spread = BigInt(state?.config.spread_ppm ?? 0), standby = BigInt(state?.config.standby_ppm ?? 0);
  const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b;
  const least = units && price ? ceil((cost(side, units, price, spread) + 2n) * 1_000_000n, 1_000_000n - standby) : undefined;
  const suggested = least === undefined ? undefined : formatAmount(withMargin(least), 2, true);
  const maxText = max ?? suggested ?? "";
  const maxUnits = parseAmount(maxText);
  const fee = maxUnits ? ceil(maxUnits * standby, 1_000_000n) : undefined;

  let problem: string | undefined;
  if (want.trim() && !units) problem = "Enter an amount, for example 10,000.";
  else if (units && state && units < state.config.min_want) problem = `The smallest order is ${money(state.config.min_want, side)}.`;
  else if (units && state && units > (side === Side.Eur ? state.reserve.eur_free : state.reserve.usd_free)) problem = "The reserve cannot cover an order this large.";
  else if (maxText.trim() && !maxUnits) problem = "Enter the most you will pay as an amount.";
  else if (least && maxUnits && maxUnits < least) problem = `At today's price this needs at least ${money(least, pay, true)}.`;
  else if (holds && maxUnits && maxUnits > holds[pay]) problem = `Your test account holds ${money(holds[pay], pay)}.`;
  else if (to.trim() && !isAddress(to.trim())) problem = "That is not a Stellar address.";
  const ready = Boolean(units && maxUnits && price && !problem && !busy);

  return (
    <form className="order" onSubmit={(e) => { e.preventDefault(); if (ready) void onPlace(side, units!, maxUnits!, to.trim() || undefined).then((ok) => ok && setMax(undefined)); }}>
      <fieldset className="sides">
        <legend>Which currency must arrive?</legend>
        {[Side.Eur, Side.Usd].map((s) => (
          <label key={s} className={s === Side.Eur ? "eur" : "usd"}>
            <input type="radio" name="side" checked={side === s} onChange={() => { setSide(s); setMax(undefined); }} />
            <span>{s === Side.Eur ? "Euros" : "Dollars"}</span>
          </label>
        ))}
      </fieldset>
      <Field label="Exactly this much must arrive" suffix={unit(side)} value={want} onChange={(v) => { setWant(v); setMax(undefined); }} />
      <Field label="Pay at most, everything included" suffix={unit(pay)} value={maxText} onChange={setMax} />
      <details>
        <summary>Send it to someone else</summary>
        <label className="field">
          <span>Stellar address that receives the {side === Side.Eur ? "euros" : "dollars"}</span>
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Your own test account" spellCheck={false} autoComplete="off" />
        </label>
      </details>
      <dl className="costs">
        <div><dt>If fully matched</dt><dd>{units && price ? money(cost(side, units, price), pay, true) : "–"}</dd></div>
        <div><dt>If not matched at all</dt><dd>{units && price ? money(cost(side, units, price, spread), pay, true) : "–"}</dd></div>
        <div><dt>Fee for guaranteed cover</dt><dd>{fee ? money(fee, pay, true) : "–"}</dd></div>
      </dl>
      <p className="hint">You get back whatever you do not spend.</p>
      <button className="primary" disabled={!ready}>{busy ?? (hasAccount ? "Place the order" : "Create a test account and order")}</button>
      <p className="problem" role="alert">{problem ?? error}</p>
      {!hasAccount && <p className="hint">No wallet needed. The page makes a test account in this browser and fills it with test money.</p>}
      {holds && <p className="hint">Your test account holds {money(holds[Side.Eur], Side.Eur)} and {money(holds[Side.Usd], Side.Usd)}.</p>}
    </form>
  );
}

function Field({ label, suffix, value, onChange }: { label: string; suffix: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <span className="amount">
        <input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
        <b>{suffix}</b>
      </span>
    </label>
  );
}

function Stage({ batch, openLabel, state, now, you, busy, onOpposite, onFill }: {
  batch?: Labelled; openLabel: number; state: DeskState; now: number; you?: string; busy?: string;
  onOpposite: (side: Side, want: bigint) => void; onFill: (b: Labelled) => void;
}) {
  const label = batch?.label ?? openLabel;
  const price = batch?.price || state.quote?.price || 0n;
  const mine = batch?.orders.find((o) => o.owner === you);
  const closed = now >= label - Number(state.config.lead);
  const auction = batch?.status === Status.Auction ? auctionPays(batch, state.config, clock()) : undefined;
  const auctionLeft = batch ? Number(batch.auction_start + state.config.auction_secs) - now : 0;
  const share = mine && price ? (() => {
    // 60% of the visitor's order, rounded to a tidy amount, so there is a match and a gap.
    const raw = cost(mine.side, (mine.want * 6n) / 10n, price);
    const step = raw > 1_000n * ONE ? 100n * ONE : 10n * ONE;
    const tidy = (raw / step) * step;
    return tidy > state.config.min_want ? tidy : state.config.min_want;
  })() : 0n;

  return (
    <>
      <h2>{mine ? `Your batch, priced at ${at(label)}` : `Next batch, priced at ${at(label)}`}</h2>
      <Track batch={batch} label={label} config={state.config} now={now} />
      <Crossing batch={batch} price={price} />
      {mine && batch && <Result batch={batch} index={batch.orders.indexOf(mine)} spread={BigInt(state.config.spread_ppm)} />}
      {mine && batch?.status === Status.Open && !closed && !batch.orders.some((o) => o.side !== mine.side) && (
        <div className="play">
          <p>Nobody is going the other way yet. Play the other business and see what matching saves you.</p>
          <button disabled={Boolean(busy)} onClick={() => onOpposite(other(mine.side), share)}>
            Order {formatAmount(share, 0)} {unit(other(mine.side))} as the other business
          </button>
        </div>
      )}
      {batch && auction && auctionLeft > 0 && (
        <div className="play">
          <p>
            Anyone can deliver the missing {money(batch.remainder, batch.short)} and take {money(auction.pays, other(batch.short))} now.
            The offer rises for {Math.ceil(auctionLeft)} more seconds, then the reserve delivers.
          </p>
          <button disabled={Boolean(busy) || auctionLeft < 8} onClick={() => onFill(batch)}>Fill the gap as the other business</button>
        </div>
      )}
    </>
  );
}

function Result({ batch, index, spread }: { batch: Labelled; index: number; spread: bigint }) {
  const [outcome, setOutcome] = useState<Outcome>();
  const order = batch.orders[index];
  const finished = batch.status >= Status.Done;
  useEffect(() => {
    setOutcome(undefined);
    if (!finished) return;
    let live = true;
    const read = async () => {
      while (live) {
        try {
          const { result } = await (await reader<Desk>(deployment.desk)).outcome({ label: BigInt(batch.label), index });
          if (live) setOutcome(result.unwrap());
          return;
        } catch {
          await sleep(3000);
        }
      }
    };
    void read();
    return () => { live = false; };
  }, [finished, batch.label, index]);

  const pay = other(order.side);
  if (!finished || !outcome) {
    return <p className="result">You asked for <b>{money(order.want, order.side)}</b> and pay at most <b>{money(order.max_pay, pay)}</b>. The reserve has set the full amount aside.</p>;
  }
  if (batch.status === Status.Void) {
    return <p className="result">No usable price came, so nothing was traded. All <b>{money(order.max_pay, pay)}</b> {order.refund_sent ? "came back" : "is coming back"}, fee included.</p>;
  }
  if (!outcome.eligible) {
    return <p className="result">The price moved past your limit, so nothing was traded. <b>{money(outcome.refund, pay)}</b> {order.refund_sent ? "came back" : "is coming back"}.</p>;
  }
  const alone = cost(order.side, order.want, batch.price, spread);
  const saved = alone - outcome.pays;
  return (
    <p className="result">
      <b>{money(order.want, order.side)}</b> {order.want_sent ? "arrived" : "is on its way"} for <b>{money(outcome.pays, pay, true)}</b>
      {" "}plus a {money(outcome.fee, pay, true)} fee. {saved > ONE / 100n && <>Matching saved you {money(saved, pay)} against the reserve's price. </>}
      {money(outcome.refund, pay)} {order.refund_sent ? "came back" : "is coming back"}.
    </p>
  );
}

function History({ batches }: { batches: Labelled[] }) {
  if (!batches.length) return null;
  const words = { [Status.Open]: "Taking orders", [Status.Auction]: "In auction", [Status.Done]: "Settled", [Status.Void]: "Refunded" };
  return (
    <section>
      <h2>Recent batches</h2>
      <div className="scroll">
        <table>
          <thead><tr><th>Priced at</th><th>Orders</th><th>Price</th><th>Euros wanted</th><th>Dollars wanted</th><th>Gap</th><th>Gap filled by</th><th>State</th></tr></thead>
          <tbody>
            {batches.slice(0, 8).map((b) => {
              const sum = (s: Side) => b.orders.filter((o) => o.side === s).reduce((a, o) => a + o.want, 0n);
              return (
                <tr key={b.label}>
                  <td>{at(b.label)}</td><td>{b.orders.length}</td><td>{b.price ? rate(b.price) : "–"}</td>
                  <td>{formatAmount(sum(Side.Eur), 0)}</td><td>{formatAmount(sum(Side.Usd), 0)}</td>
                  <td>{b.price ? (b.remainder ? `${formatAmount(b.remainder, 0)} ${unit(b.short)}` : "none") : "–"}</td>
                  <td>{!b.filler ? "–" : b.filler === deployment.reserve ? "Reserve" : <a href={explorer("account", b.filler)}>a bidder, {(b.spread_ppm / 10_000).toFixed(3)}%</a>}</td>
                  <td>{words[b.status]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function About({ state }: { state?: DeskState }) {
  return (
    <section className="about">
      <h2>Why you can trust the price and the delivery</h2>
      <ul>
        <li>Orders close one minute before the price is made, so nobody trades on a price they have already seen.</li>
        <li>The desk accepts an order only when the reserve can deliver all of it. {state && <>Right now it can cover {formatAmount(state.reserve.eur_free, 0)} EUR and {formatAmount(state.reserve.usd_free, 0)} USD.</>}</li>
        <li>If no price comes, or it jumps more than 2%, everyone gets all their money back.</li>
        <li>No one can change the terms or stop a payout. There is no admin key.</li>
      </ul>
      <p>
        <a href={explorer("contract", deployment.desk)}>The desk on Stellar Expert</a>
        <a href="https://github.com/RxSinghETH/stellar">Source code and tests</a>
        <a href="https://github.com/RxSinghETH/stellar/blob/main/docs/SPEC.md">The exact rules</a>
      </p>
      <p className="hint">Prices come from Reflector's euro feed. The code has not been audited.</p>
    </section>
  );
}

/** Does the public steps of the visitor's batch as soon as they are due, so it finishes without any server. */
function useAutopilot(batch: Labelled | undefined, state: DeskState | undefined, key: Keypair | undefined, note: (e: Entry) => void, refresh: () => Promise<void>) {
  const working = useRef(false);
  const tried = useRef(0);
  useEffect(() => {
    if (!batch || !state || !key || working.current || Date.now() - tried.current < 3500) return;
    if (!batch.orders.some((o) => o.owner === key.publicKey())) return;
    const label = BigInt(batch.label);
    const step = async (): Promise<Entry | undefined> => {
      const desk = await open<Desk>(deployment.desk, key);
      if (batch.status === Status.Open && clock() >= batch.label + 22) {
        const tx = await desk.clear({ label });
        if (tx.result.isErr()) return undefined;
        const { result, hash } = await send(tx);
        return { text: result.unwrap() === Status.Void ? "No usable price. Everyone is refunded" : "The price came and the batch was matched", hash };
      }
      if (batch.status === Status.Auction && clock() >= Number(batch.auction_start + state.config.auction_secs) + 5) {
        const { result, hash } = await send(await desk.settle({ label }));
        result.unwrap();
        return { text: `Nobody bid. The reserve delivered ${money(batch.remainder, batch.short)}`, hash };
      }
      if (batch.status >= Status.Done) {
        const index = batch.orders.findIndex((o) => !o.want_sent || !o.refund_sent);
        if (index < 0) return undefined;
        const { result, hash } = await send(await desk.pay_out({ label, index }));
        result.unwrap();
        return { text: batch.orders[index].owner === key.publicKey() ? "You were paid out" : "The other business was paid out", hash };
      }
      return undefined;
    };
    working.current = true;
    tried.current = Date.now();
    // Somebody else may take a step first. The next refresh shows it, so a failure here needs no message.
    void step().then(async (entry) => { if (entry) { note(entry); await refresh(); } }).catch(() => {}).finally(() => { working.current = false; });
  });
}
