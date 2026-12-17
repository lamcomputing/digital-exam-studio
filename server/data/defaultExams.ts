import type { Exam } from '../../src/types/exam.ts';

export const DEFAULT_EXAMS: Exam[] = [
  {
    id: 'demo-exam-rw',
    title: 'Digital Exam Portal Demo – Reading and Writing',
    skill: 'reading_writing',
    durationMinutes: 60,
    source: 'builtin',
    createdAt: '2026-01-15 09:00',
    parts: [
      {
        partNumber: 1,
        rubricCode: 'demoRwPart1',
        title: 'Part 1 (Questions 1 – 6)',
        instruction: 'For each question, choose the correct answer.',
        type: 'mcq_card_split',
        questions: [
          {
            id: 'rw1',
            number: 1,
            cardTitle: 'Notice',
            cardBody:
              "For Sale\nWomen's bicycle (small)\n11 years old - needs new tyres\nPhone Debbie - 0794587454",
            options: [
              { key: 'A', text: "The bicycle that's for sale was built for a child." },
              { key: 'B', text: 'Some parts of the bicycle must be changed.' },
              { key: 'C', text: "Debbie is selling the bike because she's too big for it now." },
            ],
            correct: 'B',
          },
          {
            id: 'rw2',
            number: 2,
            cardTitle: 'Message',
            cardBody:
              "Hi Ben\nI've booked concert tickets for both of us online. Can you give me the money this afternoon when I see you?\nTim",
            options: [
              { key: 'A', text: 'Tim thinks Ben should look on the concert website.' },
              { key: 'B', text: 'Tim hopes that Ben will be able to come with him.' },
              { key: 'C', text: 'Tim wants to know if Ben can pay him back today.' },
            ],
            correct: 'C',
          },
          {
            id: 'rw3',
            number: 3,
            cardTitle: 'Sign',
            cardBody:
              'ADVENTURE PARK\nHalf-price tickets for groups of 12 or more\nAsk at entrance',
            options: [
              { key: 'A', text: 'You get into the park by going this way.' },
              { key: 'B', text: 'It is more expensive to go here alone.' },
              { key: 'C', text: 'You will have fun if you come with friends.' },
            ],
            correct: 'B',
          },
          {
            id: 'rw4',
            number: 4,
            cardTitle: 'Message',
            cardBody:
              "Lynne\nKim's party starts at 8 p.m. but of course you don't finish work until 9. Shall we go together at 9.30? I'll pick you up.\nEmma",
            options: [
              { key: 'A', text: "Emma knows that Lynne can't be at the party when it starts." },
              { key: 'B', text: 'Emma wants to go to the party a bit later than Lynne.' },
              { key: 'C', text: 'Emma wants to go out with Lynne but not to the party.' },
            ],
            correct: 'A',
          },
          {
            id: 'rw5',
            number: 5,
            cardTitle: 'Sign',
            cardBody:
              "DAN'S ICE CREAMS\nBuy one, get one free!\n(Special offer 12 - 2 p.m. only)",
            options: [
              { key: 'A', text: 'The ice cream shop is open for only 2 hours.' },
              { key: 'B', text: 'Two ice creams will cost the same as one.' },
              { key: 'C', text: 'You can get free ice creams all afternoon.' },
            ],
            correct: 'B',
          },
          {
            id: 'rw6',
            number: 6,
            cardTitle: 'Message',
            cardBody:
              "Anna,\nSorry you missed today's class. Don't forget about the history project we're working on together - the teacher wants it by Friday. Call me!\nSophie",
            prompt: 'Why did Sophie write this message?',
            options: [
              { key: 'A', text: 'to check if Anna has completed her homework' },
              { key: 'B', text: 'to let Anna know what they did in class today' },
              { key: 'C', text: 'to ask Anna to contact her about the homework' },
            ],
            correct: 'C',
          },
        ],
      },
      {
        partNumber: 2,
        rubricCode: 'demoRwPart2',
        title: 'Part 2 (Questions 7 – 13)',
        instruction: 'For each question, choose the correct answer.',
        type: 'split_mcq',
        passageTitle: 'Young blog writers',
        passageBlocks: [
          {
            heading: 'Tasha',
            paragraphs: [
              "Last year I wrote for my college magazine, which I found really difficult, but I don't think it's hard to write a good blog. Mine is about things from daily life that make me laugh. My older brother also has a blog, but we're writing about different subjects. We don't discuss what we're planning, but we read each other's blogs sometimes. I like giving advice to people who write in asking for it – it's good to know I've helped.",
            ],
          },
          {
            heading: 'Danni',
            paragraphs: [
              "I started writing my popular film blog because I love movies. I like it when readers send me articles by email about a film they've seen, and I put these on my blog for everyone to read. I'm still at college, so I'm careful about spending too long on my blog, which is difficult as writing well takes time. I don't think I'll write it for much longer. I'm busy, and it's time to do something new.",
            ],
          },
          {
            heading: 'Chrissie',
            paragraphs: [
              "I began writing on a school magazine. I stopped after a few years, but I missed it, so I started my own – I'm still writing it now! The blog's new for me, and I write about daily life. I get ideas from friends or my sister when I can't decide what to write about – we always think of something interesting, sad or serious. At first, almost nobody visited my site, but now more do, I've had some lovely comments.",
            ],
          },
        ],
        questions: [
          {
            id: 'rw7',
            number: 7,
            prompt: 'Who writes both a magazine and a blog?',
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'C',
          },
          {
            id: 'rw8',
            number: 8,
            prompt: 'Who says that studying and writing a blog at the same time can be hard?',
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'B',
          },
          {
            id: 'rw9',
            number: 9,
            prompt: 'Who answers questions from other people who read her blog?',
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'A',
          },
          {
            id: 'rw10',
            number: 10,
            prompt: 'Who plans to stop writing her blog soon?',
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'B',
          },
          {
            id: 'rw11',
            number: 11,
            prompt: "Who didn't have many people reading her blog in the beginning?",
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'C',
          },
          {
            id: 'rw12',
            number: 12,
            prompt: 'Who asks a member of her family to help her write her blog?',
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'C',
          },
          {
            id: 'rw13',
            number: 13,
            prompt: 'Who says writing a blog is easier than some other types of writing?',
            options: [
              { key: 'A', text: 'Tasha' },
              { key: 'B', text: 'Danni' },
              { key: 'C', text: 'Chrissie' },
            ],
            correct: 'A',
          },
        ],
      },
      {
        partNumber: 3,
        rubricCode: 'demoRwPart3',
        title: 'Part 3 (Questions 14 – 18)',
        instruction: 'For each question, choose the correct answer.',
        type: 'split_mcq',
        passageTitle: 'A family of dancers',
        passageBlocks: [
          {
            paragraphs: [
              'The women in the Watson family are all crazy about ballet. These days, Alice Watson gives ballet lessons, but for many years, she was a dancer with the National Ballet Company. Her mother, Hannah, also had a full-time job there, making costumes for the dancers.',
              "Alice's daughter Demi started learning ballet as soon as she could walk. 'I never taught her,' says Alice, 'because she never let me.' Now aged sixteen, Demi is a member of the ballet company where her mother was the star dancer for many years.",
              "Alice's husband, Jack, is an electrician. They met while he was working at a theatre where she was dancing and got married soon after. 'When Demi started dancing, the house was too small for her and Alice to practise in so I made the garage into a dance studio. Now the living room is nice and quiet when I'm watching television!' he says.",
              "Last month, Demi was invited to dance in the ballet Swan Lake. Of course, Alice and Hannah were in the audience and even Jack was there, which made it very special for Demi. Jack says, 'I'm not that interested in ballet myself but it's fantastic seeing Demi taking her first steps with Alice's old company!' Demi was wearing a dress that Hannah made for Alice many years before.",
              "'It was very exciting for all of us,' says Hannah. 'Demi's way of dancing is very like Alice's. I know I'm her grandmother, but I think she has a great future!'",
            ],
          },
        ],
        questions: [
          {
            id: 'rw14',
            number: 14,
            prompt: "What is Alice Watson's job now?",
            options: [
              { key: 'A', text: 'dancer' },
              { key: 'B', text: 'teacher' },
              { key: 'C', text: 'dress-maker' },
            ],
            correct: 'B',
          },
          {
            id: 'rw15',
            number: 15,
            prompt: 'Demi had her first ballet lessons',
            options: [
              { key: 'A', text: 'at a very young age.' },
              { key: 'B', text: 'at the National Ballet Company.' },
              { key: 'C', text: 'from her mother.' },
            ],
            correct: 'A',
          },
          {
            id: 'rw16',
            number: 16,
            prompt: 'Jack helped his wife and daughter by',
            options: [
              { key: 'A', text: 'moving to a larger house.' },
              { key: 'B', text: 'letting them use the living room for dancing.' },
              { key: 'C', text: 'making a place for them to practise in.' },
            ],
            correct: 'C',
          },
          {
            id: 'rw17',
            number: 17,
            prompt: 'What was the best thing about the Swan Lake show for Demi?',
            options: [
              { key: 'A', text: 'It was her first show with the company.' },
              { key: 'B', text: 'All her family were there.' },
              { key: 'C', text: 'She was wearing a new dress.' },
            ],
            correct: 'B',
          },
          {
            id: 'rw18',
            number: 18,
            prompt: 'Hannah says that Demi',
            options: [
              { key: 'A', text: 'will be a star one day.' },
              { key: 'B', text: 'is her favourite granddaughter.' },
              { key: 'C', text: 'dances better than Alice did.' },
            ],
            correct: 'A',
          },
        ],
      },
      {
        partNumber: 4,
        rubricCode: 'demoRwPart4',
        title: 'Part 4 (Questions 19 – 24)',
        instruction: 'For each question, choose the correct answer.',
        type: 'split_cloze_mcq',
        passageTitle: 'William Perkin',
        passageTemplate:
          "William Perkin was born in London in 1838. As a child he had many hobbies, including model making and photography. But it was the {{gap:19}} of chemistry that really interested him. At the age of 15, he went to college to study it.\n\nWhile he was there, he was {{gap:20}} to make a medicine from coal. This didn't go well, but when he was working on the problem, he found a cheap {{gap:21}} to make the colour purple. At that {{gap:22}} it was very expensive to make clothes in different colours. William knew he could make a business out of his new colour. Helped by his father and brother, William {{gap:23}} his own factory to make the colour. It sold well, and soon purple clothes {{gap:24}} very popular in England and the rest of the world.",
        questions: [
          {
            id: 'rw19',
            number: 19,
            options: [
              { key: 'A', text: 'class' },
              { key: 'B', text: 'subject' },
              { key: 'C', text: 'course' },
            ],
            correct: 'B',
          },
          {
            id: 'rw20',
            number: 20,
            options: [
              { key: 'A', text: 'thinking' },
              { key: 'B', text: 'trying' },
              { key: 'C', text: 'deciding' },
            ],
            correct: 'B',
          },
          {
            id: 'rw21',
            number: 21,
            options: [
              { key: 'A', text: 'way' },
              { key: 'B', text: 'path' },
              { key: 'C', text: 'plan' },
            ],
            correct: 'A',
          },
          {
            id: 'rw22',
            number: 22,
            options: [
              { key: 'A', text: 'day' },
              { key: 'B', text: 'time' },
              { key: 'C', text: 'hour' },
            ],
            correct: 'B',
          },
          {
            id: 'rw23',
            number: 23,
            options: [
              { key: 'A', text: 'brought' },
              { key: 'B', text: 'turned' },
              { key: 'C', text: 'opened' },
            ],
            correct: 'C',
          },
          {
            id: 'rw24',
            number: 24,
            options: [
              { key: 'A', text: 'began' },
              { key: 'B', text: 'arrived' },
              { key: 'C', text: 'became' },
            ],
            correct: 'C',
          },
        ],
      },
      {
        partNumber: 5,
        rubricCode: 'demoRwPart5',
        title: 'Part 5 (Questions 25 – 30)',
        instruction: 'For each question, write the correct answer. Write ONE word for each gap.',
        type: 'cloze_open',
        passageTitle: 'Email: Maria to John',
        passageHeaderMeta: 'From: Maria  ·  To: John',
        passageTemplate:
          "I hope (0) you are well. I'm having a great holiday here in Thailand. Our hotel is very nice and there are a lot of good restaurants near it.\n\nYesterday morning, we went to {{gap:25}} lovely beach. We had to leave before lunch because it was very hot. We went to a party {{gap:26}} the evening in the centre {{gap:27}} the town. Everyone had a good time and we got back at midnight. Tomorrow, we want to {{gap:28}} on a boat trip or {{gap:29}} tennis.\n\nI'll show you my photos {{gap:30}} I get back.\n\nSee you soon,\nMaria",
        questions: [
          { id: 'rw25', number: 25, correctList: ['a'] },
          { id: 'rw26', number: 26, correctList: ['in'] },
          { id: 'rw27', number: 27, correctList: ['of'] },
          { id: 'rw28', number: 28, correctList: ['go'] },
          { id: 'rw29', number: 29, correctList: ['play'] },
          { id: 'rw30', number: 30, correctList: ['when'] },
        ],
      },
      {
        partNumber: 6,
        rubricCode: 'demoRwPart6',
        title: 'Part 6 (Question 31)',
        instruction: 'Write 25 words or more.',
        type: 'writing',
        questions: [
          {
            id: 'rw31',
            number: 31,
            minWords: 25,
            maxChars: 10000,
            prompt:
              'You want to go swimming on Saturday with your English friend, Toni. Write an email to Toni.\n\nIn your email:\n• ask Toni to go swimming with you on Saturday\n• say where you want to go swimming\n• say how you will travel there.',
          },
        ],
      },
      {
        partNumber: 7,
        rubricCode: 'demoRwPart7',
        title: 'Part 7 (Question 32)',
        instruction:
          'Look at the three pictures. Write the story shown in the pictures. Write 35 words or more.',
        type: 'writing_pictures',
        questions: [
          {
            id: 'rw32',
            number: 32,
            minWords: 35,
            maxChars: 10000,
            prompt:
              'Look at the three pictures below and write the story shown in the pictures.',
          },
        ],
      },
    ],
  },
  {
    id: 'demo-exam-listening',
    title: 'Digital Exam Portal Demo – Listening (Sample Test)',
    skill: 'listening',
    durationMinutes: 35,
    source: 'builtin',
    createdAt: '2026-01-15 09:05',
    parts: [
      {
        partNumber: 1,
        rubricCode: 'demoLPart1',
        title: 'Part 1 (Questions 1 – 5)',
        instruction: 'For each question, choose the correct answer.',
        type: 'listening_mcq',
        audioScript:
          "Question 1: Where will Claire meet Alex? Alex: Hi Claire, are we still meeting at the cafe? Claire: Actually, I need to get my hair cut first, and the art gallery is closed. Let's meet at the cafe at 2 o'clock. Question 2: What time should the man telephone again? Woman: Sorry, Mr. Jones is in a meeting until 12 o'clock. Could you call back at half past twelve? Question 3: When are they going to have the party? Boy: Is the party on July 11th? Girl: No, that's too soon. Let's have it on July 18th instead of July 25th. Question 4: What was the weather like on the picnic? Girl: Did it rain on your picnic? Boy: No, it wasn't rainy, and the sun didn't come out either—it was super windy! Question 5: How much are the shorts? Customer: How much are these shorts? Are they 20 pounds? Shopkeeper: They were 20 pounds yesterday, now there's 5 pounds off, so they are 15 pounds.",
        questions: [
          {
            id: 'l1',
            number: 1,
            prompt: 'Where will Claire meet Alex?',
            options: [
              { key: 'A', text: 'Art Gallery' },
              { key: 'B', text: 'Hairdresser' },
              { key: 'C', text: 'Café' },
            ],
            correct: 'C',
          },
          {
            id: 'l2',
            number: 2,
            prompt: 'What time should the man telephone again?',
            options: [
              { key: 'A', text: '10:15' },
              { key: 'B', text: '6:00' },
              { key: 'C', text: '12:30' },
            ],
            correct: 'C',
          },
          {
            id: 'l3',
            number: 3,
            prompt: 'When are they going to have the party?',
            options: [
              { key: 'A', text: 'July 11' },
              { key: 'B', text: 'July 18' },
              { key: 'C', text: 'July 25' },
            ],
            correct: 'B',
          },
          {
            id: 'l4',
            number: 4,
            prompt: 'What was the weather like on the picnic?',
            options: [
              { key: 'A', text: 'Sunny' },
              { key: 'B', text: 'Rainy' },
              { key: 'C', text: 'Windy' },
            ],
            correct: 'C',
          },
          {
            id: 'l5',
            number: 5,
            prompt: 'How much are the shorts?',
            options: [
              { key: 'A', text: '£5' },
              { key: 'B', text: '£15' },
              { key: 'C', text: '£20' },
            ],
            correct: 'B',
          },
        ],
      },
      {
        partNumber: 2,
        rubricCode: 'demoLPart2',
        title: 'Part 2 (Questions 6 – 10)',
        instruction:
          'For each question, write the correct answer. Write ONE word or a number or a date or a time.',
        type: 'listening_form',
        audioScript:
          "Teacher: Listen carefully everyone. Sunshine Holidays is looking for students to work in children's summer camps. The dates of the jobs are from 15th June to 20th August. Staff must be 18 years old. All staff must be able to swim. You will earn 220 pounds per week. To apply, please send a letter and a photo.",
        formTitle: 'Jobs for students with Sunshine Holidays',
        formRows: [
          { label: 'Work in:', staticText: "Children's summer camps" },
          { label: 'Dates of jobs:', prefix: '15th June – 20th', qId: 'l6', number: 6 },
          { label: 'Staff must be:', suffix: 'years old', qId: 'l7', number: 7 },
          { label: 'Staff must be able to:', qId: 'l8', number: 8 },
          { label: 'Staff will earn:', prefix: '£', suffix: 'per week', qId: 'l9', number: 9 },
          { label: 'Send a letter and:', qId: 'l10', number: 10 },
        ],
        questions: [
          { id: 'l6', number: 6, correctList: ['august'] },
          { id: 'l7', number: 7, correctList: ['18', 'eighteen'] },
          { id: 'l8', number: 8, correctList: ['swim'] },
          { id: 'l9', number: 9, correctList: ['220'] },
          { id: 'l10', number: 10, correctList: ['photo', 'photograph'] },
        ],
      },
    ],
  },
];
