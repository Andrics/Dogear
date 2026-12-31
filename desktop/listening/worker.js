// The process that listens. Dogear starts it for one recording and stops it afterwards, which
// gives all of the memory back.
import { startEngine } from './engine.js'

/** @type {ReturnType<typeof startEngine> | undefined} */
let engine

process.parentPort.on('message', async ({ data }) => {
  const { id, action, what } = data
  try {
    let answer
    if (action === 'start') engine = startEngine(what)
    else if (action === 'voice') answer = await engine?.voice(what)
    else if (action === 'hear') answer = await engine?.hear(what)
    process.parentPort.postMessage({ id, answer })
  } catch (error) {
    process.parentPort.postMessage({ id, error: String(error) })
  }
})
