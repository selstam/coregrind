export function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="page placeholder-page">
      <div className="eyebrow">COREGRIND / {title.toUpperCase()}</div>
      <div className="placeholder-card">
        <span className="placeholder-card__number">COMING IN A FUTURE PHASE</span>
        <h1>{title}</h1>
        <p>This area is part of the CoreGrind roadmap and has not been implemented yet.</p>
        <span className="placeholder-card__line" />
      </div>
    </div>
  )
}
