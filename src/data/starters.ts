import type { Lesson } from '../db'
import { buildLesson } from '../lib/lesson'

// "The folded page", a short story written for Dogear. Each line is one sentence and
// an empty line starts a new paragraph. Every version has the same fifteen sentences.

const ENGLISH = `Every Saturday, Clara goes to the market.
She doesn't need anything, but she likes to look.
Today she finds an old book on a small table.

The book is cheap because the cover is broken.
Clara opens it and sees a page with a folded corner.
On that page, someone has written a question: are you happy here?

Clara asks the seller whose book it was.
The seller is an old man with a green hat.
He looks at the page and smiles.
It was his book, forty years ago.

Clara wants to know the answer.
The man points to the sea and to his table full of books.
He is still here, he says.

Clara buys the book and walks home slowly.
That night, she folds the corner of another page.`

const STORIES: Record<string, { title: string; text: string }> = {
  es: {
    title: 'La página doblada',
    text: `Todos los sábados, Clara va al mercado.
No necesita nada, pero le gusta mirar.
Hoy encuentra un libro viejo en una mesa pequeña.

El libro es barato porque la cubierta está rota.
Clara lo abre y ve una página con la esquina doblada.
En esa página, alguien ha escrito una pregunta: ¿eres feliz aquí?

Clara le pregunta al vendedor de quién era el libro.
El vendedor es un hombre mayor con un sombrero verde.
Él mira la página y sonríe.
Era su libro, hace cuarenta años.

Clara quiere saber la respuesta.
El hombre señala el mar y su mesa llena de libros.
Todavía está aquí, dice.

Clara compra el libro y camina despacio a casa.
Esa noche, dobla la esquina de otra página.`,
  },
  fr: {
    title: 'La page pliée',
    text: `Tous les samedis, Clara va au marché.
Elle n'a besoin de rien, mais elle aime regarder.
Aujourd'hui, elle trouve un vieux livre sur une petite table.

Le livre n'est pas cher parce que la couverture est abîmée.
Clara l'ouvre et voit une page avec un coin plié.
Sur cette page, quelqu'un a écrit une question : es-tu heureux ici ?

Clara demande au vendeur à qui était ce livre.
Le vendeur est un vieil homme avec un chapeau vert.
Il regarde la page et sourit.
C'était son livre, il y a quarante ans.

Clara veut connaître la réponse.
L'homme montre la mer et sa table pleine de livres.
Il est toujours ici, dit-il.

Clara achète le livre et rentre lentement à la maison.
Ce soir-là, elle plie le coin d'une autre page.`,
  },
  de: {
    title: 'Die geknickte Seite',
    text: `Jeden Samstag geht Clara auf den Markt.
Sie braucht nichts, aber sie schaut gern.
Heute findet sie ein altes Buch auf einem kleinen Tisch.

Das Buch ist billig, weil der Einband kaputt ist.
Clara öffnet es und sieht eine Seite mit einer geknickten Ecke.
Auf dieser Seite hat jemand eine Frage geschrieben: Bist du hier glücklich?

Clara fragt den Verkäufer, wem das Buch gehört hat.
Der Verkäufer ist ein alter Mann mit einem grünen Hut.
Er schaut die Seite an und lächelt.
Es war sein Buch, vor vierzig Jahren.

Clara möchte die Antwort wissen.
Der Mann zeigt auf das Meer und auf seinen Tisch voller Bücher.
Er ist immer noch hier, sagt er.

Clara kauft das Buch und geht langsam nach Hause.
An diesem Abend knickt sie die Ecke einer anderen Seite um.`,
  },
  it: {
    title: 'La pagina piegata',
    text: `Ogni sabato Clara va al mercato.
Non ha bisogno di niente, ma le piace guardare.
Oggi trova un vecchio libro su un piccolo tavolo.

Il libro costa poco perché la copertina è rotta.
Clara lo apre e vede una pagina con un angolo piegato.
Su quella pagina qualcuno ha scritto una domanda: sei felice qui?

Clara chiede al venditore di chi era il libro.
Il venditore è un uomo anziano con un cappello verde.
Lui guarda la pagina e sorride.
Era il suo libro, quarant'anni fa.

Clara vuole sapere la risposta.
L'uomo indica il mare e il suo tavolo pieno di libri.
È ancora qui, dice.

Clara compra il libro e torna a casa lentamente.
Quella sera piega l'angolo di un'altra pagina.`,
  },
  pt: {
    title: 'A página dobrada',
    text: `Todos os sábados, Clara vai ao mercado.
Ela não precisa de nada, mas gosta de olhar.
Hoje ela encontra um livro velho em uma mesa pequena.

O livro é barato porque a capa está rasgada.
Clara abre o livro e vê uma página com o canto dobrado.
Nessa página, alguém escreveu uma pergunta: você é feliz aqui?

Clara pergunta ao vendedor de quem era o livro.
O vendedor é um homem idoso com um chapéu verde.
Ele olha para a página e sorri.
Era o livro dele, há quarenta anos.

Clara quer saber a resposta.
O homem aponta para o mar e para a sua mesa cheia de livros.
Ele ainda está aqui, diz ele.

Clara compra o livro e volta devagar para casa.
Naquela noite, ela dobra o canto de outra página.`,
  },
  nl: {
    title: 'De gevouwen bladzijde',
    text: `Elke zaterdag gaat Clara naar de markt.
Ze heeft niets nodig, maar ze kijkt graag rond.
Vandaag vindt ze een oud boek op een kleine tafel.

Het boek is goedkoop omdat de kaft kapot is.
Clara doet het open en ziet een bladzijde met een gevouwen hoek.
Op die bladzijde heeft iemand een vraag geschreven: ben je hier gelukkig?

Clara vraagt de verkoper van wie het boek was.
De verkoper is een oude man met een groene hoed.
Hij kijkt naar de bladzijde en glimlacht.
Het was zijn boek, veertig jaar geleden.

Clara wil het antwoord weten.
De man wijst naar de zee en naar zijn tafel vol boeken.
Hij is nog steeds hier, zegt hij.

Clara koopt het boek en loopt langzaam naar huis.
Die avond vouwt ze de hoek van een andere bladzijde om.`,
  },
  ru: {
    title: 'Загнутая страница',
    text: `Каждую субботу Клара ходит на рынок.
Ей ничего не нужно, но она любит смотреть.
Сегодня она находит старую книгу на маленьком столе.

Книга дешёвая, потому что обложка порвана.
Клара открывает её и видит страницу с загнутым уголком.
На этой странице кто-то написал вопрос: ты здесь счастлив?

Клара спрашивает продавца, чья это была книга.
Продавец — старик в зелёной шляпе.
Он смотрит на страницу и улыбается.
Это была его книга, сорок лет назад.

Клара хочет узнать ответ.
Старик показывает на море и на свой стол, полный книг.
Он всё ещё здесь, говорит он.

Клара покупает книгу и медленно идёт домой.
В тот вечер она загибает уголок другой страницы.`,
  },
  ja: {
    title: '折られたページ',
    text: `毎週土曜日、クララは市場に行きます。
必要なものはありませんが、見るのが好きです。
今日は小さなテーブルの上で古い本を見つけます。

表紙が破れているので、その本は安いです。
クララは本を開いて、角が折られたページを見ます。
そのページに、だれかが質問を書いていました。

クララは店の人に、だれの本だったのか聞きます。
店の人は緑の帽子をかぶったおじいさんです。
おじいさんはページを見て、ほほえみます。
それは四十年前、おじいさんの本でした。

クララは答えを知りたいです。
おじいさんは海と、本でいっぱいのテーブルを指さします。
まだここにいるよ、と言います。

クララは本を買って、ゆっくり家に帰ります。
その夜、クララは別のページの角を折ります。`,
  },
  zh: {
    title: '折角的那一页',
    text: `每个星期六，克拉拉都去市场。
她什么都不需要，但是她喜欢看看。
今天她在一张小桌子上找到一本旧书。

这本书很便宜，因为封面破了。
克拉拉打开书，看到有一页折了角。
在那一页上，有人写了一个问题：你在这里幸福吗？

克拉拉问卖书的人，这是谁的书。
卖书的人是一位戴绿帽子的老人。
他看着那一页，笑了。
四十年前，这是他的书。

克拉拉想知道答案。
老人指了指大海，又指了指他那张摆满书的桌子。
他说，他还在这里。

克拉拉买了书，慢慢地走回家。
那天晚上，她把另一页折了一个角。`,
  },
}

// The Japanese version leaves the question itself for the reader to imagine.
const DIFFERENT: Record<string, Record<number, string>> = {
  ja: { 5: 'On that page, someone had written a question.' },
}

export const STARTER_LANGUAGES = Object.keys(STORIES)

const lines = (text: string) => text.split('\n').filter(Boolean)

export function starterLessons(lang: string): Lesson[] {
  const story = STORIES[lang]
  if (!story) return []
  const translations = lines(ENGLISH).map((line, i) => DIFFERENT[lang]?.[i] ?? line)
  // Chinese and Japanese put no space between sentences.
  const space = lang === 'zh' || lang === 'ja' ? '' : ' '
  const text = story.text
    .split('\n\n')
    .map((paragraph) => paragraph.replaceAll('\n', space))
    .join('\n')
  return [
    buildLesson(
      { title: story.title, text, translations },
      lang,
      // A fixed id and an old date, so that a copy that has been read always wins a merge.
      { id: `starter-${lang}-1`, course: 'Start here', updatedAt: 1 },
    ),
  ]
}
