/** Lets the open view close something when the Android back button is pressed. */
let handler: (() => boolean) | null = null

export function setBackHandler(next: (() => boolean) | null) {
  handler = next
}

/** True when something was closed, so the app should stay where it is. */
export function closeOnBack(): boolean {
  return handler?.() ?? false
}
