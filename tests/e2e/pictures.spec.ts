import { expect, type Locator, type Page, test } from '@playwright/test'
import { addPicture, begin, choosePicture, editPicture, STORY } from './helpers'

/** The colours at the left and right edge of what shows on the screen. */
async function edges(page: Page, target: Locator): Promise<string[]> {
  await target.scrollIntoViewIfNeeded()
  const shot = (await target.screenshot()).toString('base64')
  return page.evaluate(async (source) => {
    const image = new Image()
    image.src = `data:image/png;base64,${source}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d') as CanvasRenderingContext2D
    context.drawImage(image, 0, 0)
    const y = Math.floor(image.height / 2)
    return [0.1, 0.9].map((x) => {
      const [r = 0, , b = 0] = context.getImageData(Math.floor(image.width * x), y, 1, 1).data
      return r > b ? 'red' : 'blue'
    })
  }, shot)
}

const row = (page: Page) => page.locator('.lesson').filter({ hasText: STORY })
const frame = (page: Page) => page.locator('.crop')
const ratio = async (target: Locator) => {
  const box = await target.boundingBox()
  return (box?.width ?? 0) / (box?.height ?? 1)
}

test('gives a lesson a picture, dragged to the part that matters', async ({ page }, info) => {
  await begin(page)
  await expect(row(page).locator('.thumb-plain')).toHaveText('L')
  await editPicture(page, 'Add a picture')
  await choosePicture(page)
  await page.getByText('Square', { exact: true }).click()
  expect(await ratio(frame(page))).toBeCloseTo(1, 1)
  expect(await edges(page, frame(page))).toEqual(['red', 'blue'])

  const box = await frame(page).boundingBox()
  if (!box) throw new Error('The picture has no place on the page.')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.9, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.1, y, { steps: 5 })
  await page.mouse.up()
  expect(await edges(page, frame(page))).toEqual(['blue', 'blue'])
  await page.screenshot({ path: info.outputPath('editor.png'), fullPage: true })
  await page.getByRole('button', { name: 'Save' }).click()

  const thumb = row(page).locator('.thumb')
  await expect(thumb.locator('img')).toBeVisible()
  expect(await ratio(thumb)).toBeCloseTo(1, 1)
  expect(await edges(page, thumb)).toEqual(['blue', 'blue'])
  await page.screenshot({ path: info.outputPath('library.png') })

  // It is still there after a restart, and opens the way it was left.
  await page.reload()
  await expect(thumb.locator('img')).toBeVisible()
  await editPicture(page, 'Change picture')
  expect(await edges(page, frame(page))).toEqual(['blue', 'blue'])
  await expect(page.getByLabel('Square')).toBeChecked()
  await frame(page).focus()
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft')
  expect(await edges(page, frame(page))).toEqual(['red', 'red'])
  await page.getByRole('link', { name: 'Cancel' }).click()
  expect(await edges(page, thumb)).toEqual(['blue', 'blue'])
})

test('zooms in, or takes the whole picture', async ({ page }) => {
  await begin(page)
  await editPicture(page, 'Add a picture')
  await choosePicture(page)
  await page.getByText('Wide', { exact: true }).click()
  await page.getByLabel('Zoom').fill('3')
  await frame(page).focus()
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight')
  expect(await edges(page, frame(page))).toEqual(['blue', 'blue'])

  await page.getByText('Whole', { exact: true }).click()
  await expect(page.getByLabel('Zoom')).toHaveCount(0)
  expect(await edges(page, frame(page))).toEqual(['red', 'blue'])
  await page.getByRole('button', { name: 'Save' }).click()
  const thumb = row(page).locator('.thumb')
  await expect(thumb.locator('img')).toBeVisible()
  expect(await ratio(thumb)).toBeCloseTo(2, 1)
  expect(await edges(page, thumb)).toEqual(['red', 'blue'])
})

test('removes a picture, and both that and deleting the lesson can be undone', async ({ page }) => {
  await begin(page)
  await addPicture(page)
  const thumb = row(page).locator('.thumb img')
  await expect(thumb).toBeVisible()

  await editPicture(page, 'Change picture')
  await page.getByRole('button', { name: 'Remove picture' }).click()
  await expect(row(page).locator('.thumb-plain')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(thumb).toBeVisible()

  await page.getByLabel(`Options for ${STORY}`).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(row(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(thumb).toBeVisible()
})

test('explains a file that is not a picture, and keeps the one that is there', async ({ page }) => {
  await begin(page)
  await editPicture(page, 'Add a picture')
  await choosePicture(page)
  await page
    .getByLabel('Picture file')
    .setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('no') })
  await expect(page.getByText(/can't open this picture/)).toBeVisible()
  await expect(frame(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled()
})

test('goes into a backup', async ({ page, browser }) => {
  await begin(page)
  await addPicture(page)
  await expect(row(page).locator('.thumb img')).toBeVisible()
  await page.goto('/#/settings')
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save a backup' }).click()
  const path = await (await waiting).path()

  const other = await (await browser.newContext()).newPage()
  await begin(other)
  await other.goto('/#/settings')
  await other.getByLabel('Backup file').setInputFiles(path)
  await expect(other.getByText(/pictures: 1/)).toBeVisible()
  await other.goto('/#/library')
  await expect(row(other).locator('.thumb img')).toBeVisible()
  await other.context().close()
})
