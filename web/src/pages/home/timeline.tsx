const MOMENTS = [
  {
    at: "−6:00",
    name: "Orders open",
    text: "Say what must arrive and the most you pay. The reserve sets it all aside.",
  },
  { at: "−1:00", name: "Orders close", text: "The price does not exist yet, so nobody can trade on it." },
  { at: "0:00", name: "Price", text: "Reflector publishes one euro price. This batch can use no other." },
  {
    at: "+0:25",
    name: "Match and auction",
    text: "Opposite orders trade at that price. The gap is auctioned for a minute.",
  },
  { at: "+1:25", name: "Delivery", text: "Exact amounts arrive. What you did not spend comes back." },
];

export function Timeline() {
  return (
    <section>
      <h2>One batch, start to finish</h2>
      <ol className="timeline">
        {MOMENTS.map((moment) => (
          <li key={moment.at}>
            <time>{moment.at}</time>
            <h3>{moment.name}</h3>
            <p>{moment.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
