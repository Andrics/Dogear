const address = 'andr1csofficial@gmail.com'

export function FeedbackAddress() {
  return <a href={`mailto:${address}?subject=Dogear%20feedback`}>{address}</a>
}
