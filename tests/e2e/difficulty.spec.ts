import { expect, type Page, test } from '@playwright/test'
import { begin, lessonInfo, row, STORY } from './helpers'

test.beforeEach(({ page }) => {
  // Any uncaught error fails the test that caused it.
  page.on('pageerror', (error) => {
    throw error
  })
})

const HARD = `El tribunal constitucional repudió por unanimidad la controvertida enmienda, argumentando que su indiscriminada restricción de la supervisión parlamentaria contravenía principios fundamentales consagrados en la jurisprudencia anterior. Los comentaristas advirtieron, no obstante, que la sentencia, aunque minuciosamente fundamentada, exacerbaría el antagonismo entre la judicatura y un poder ejecutivo cada vez más beligerante, cuyos partidarios han insinuado reiteradamente que los magistrados albergan lealtades partidistas incompatibles con su mandato.`

async function add(page: Page, title: string, text: string) {
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill(title)
  await page.getByRole('textbox', { name: /^Text/ }).fill(text)
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page).toHaveURL(/#\/read\//)
  await page.goto('/#/library')
}

test('lessons show how hard they are, and can be picked by it', async ({ page }, info) => {
  await begin(page)
  const flair = (title: string) => row(page, title).locator('.level-flair')
  await expect(flair(STORY)).toHaveText('Beginner')
  await expect(page.getByLabel('Difficulty')).toHaveCount(0)

  await add(page, 'Una sentencia', HARD)
  await add(page, 'Una nota', 'Tengo un perro.')
  await expect(flair('Una sentencia')).toHaveText('Advanced')
  await expect(row(page, 'Una nota')).toBeVisible()
  await expect(flair('Una nota')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('library.png') })

  await page.getByLabel('Difficulty').selectOption('Advanced')
  await expect(page.locator('.lesson')).toHaveCount(1)
  await expect(row(page, 'Una sentencia')).toBeVisible()
  await page.getByLabel('Difficulty').selectOption('Any')
  await expect(page.locator('.lesson')).toHaveCount(3)

  await lessonInfo(page, 'Una sentencia')
  const difficulty = page.getByRole('region', { name: 'Difficulty' })
  await expect(difficulty).toContainText('Advanced')
  await expect(difficulty).toContainText("isn't an official level")
  await page.screenshot({ path: info.outputPath('info.png'), fullPage: true })

  await page.goto('/#/library')
  await lessonInfo(page, 'Una nota')
  await expect(difficulty).toContainText('too short')
})

test('languages without a level say so', async ({ page }) => {
  await begin(page, 'Vietnamese')
  await add(page, 'Con chó', 'Tôi có một con chó. '.repeat(20))
  await expect(row(page, 'Con chó')).toBeVisible()
  await lessonInfo(page, 'Con chó')
  await expect(page.getByRole('region', { name: 'Difficulty' })).toContainText(
    "can't tell yet how hard Vietnamese texts are",
  )
  await expect(page.locator('.level-flair')).toHaveCount(0)
})
