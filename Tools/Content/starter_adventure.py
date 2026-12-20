#!/usr/bin/env python3
"""Source of the built-in KNOWVERSE starter adventure ("How Computers Think").

Run:  python3 Tools/Content/starter_adventure.py
Writes Assets/Resources/Knowverse/StarterAdventure.json (loaded by AdventureLibrary)
and Backend/supabase/migrations/20261220000003_knowverse_starter_adventure.sql (so the server can grade it).

Every question lists its correct option FIRST here; the script places it at a varied
position so answers are not always "A". The game also shuffles options at play time.
"""
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
XP = {"Easy": 10, "Medium": 20, "Hard": 30}


def q(text, correct, wrong, explanation, difficulty="Easy"):
    assert len(wrong) == 3, text
    return {"text": text, "correct": correct, "wrong": wrong, "explanation": explanation, "difficulty": difficulty}


def npc(name, role, greeting, offer, completion):
    return {"name": name, "role": role, "greeting": greeting, "offer": offer, "completion": completion}


LEVELS = [
    {
        "title": "Bits & Bytes",
        "description": "In Lumen Village every lantern is either on or off. Learn how computers turn those two states into numbers, letters and everything else.",
        "topics": ["Bits", "Binary numbers", "Bytes", "Text encoding"],
        "missions": [
            {
                "title": "The Language of Switches",
                "description": "Help the village tinkerer read the lantern code.",
                "npc": npc("Mira", "Village Tinkerer",
                           "Ah, a traveler! Look at these lanterns: on, off, on, on. They are talking, you know.",
                           "Computers speak in only two symbols. Prove you can read them and I will teach you the lantern code.",
                           "You read the lanterns like a true tinkerer. Two symbols, endless meaning!"),
                "questions": [
                    q("What is a bit?", "A single binary digit: 0 or 1",
                      ["A group of eight digits", "A small computer program", "One dot of light on a screen"],
                      "A bit (binary digit) is the smallest unit of data. It holds one of two values, 0 or 1."),
                    q("How many different values can 3 bits represent?", "8", ["3", "6", "9"],
                      "Each bit doubles the possibilities: 2 x 2 x 2 = 8 (from 000 to 111)."),
                    q("What is the binary number 1011 in decimal?", "11", ["13", "9", "1011"],
                      "Binary places are worth 8, 4, 2 and 1. 1011 = 8 + 0 + 2 + 1 = 11.", "Medium"),
                    q("Why do computers use binary inside?",
                      "Electronic circuits can reliably tell two states apart, like on and off",
                      ["Binary numbers use less paper", "It keeps programs secret from people", "Computers cannot count past two"],
                      "Transistors act like tiny switches. Telling only two states apart (on/off) is fast and very reliable, and any number can be built from them.",
                      "Medium"),
                ],
            },
            {
                "title": "Bytes and Letters",
                "description": "The archivist stores whole books as numbers. Find out how.",
                "npc": npc("Old Tomas", "Village Archivist",
                           "Every scroll in my archive is stored as numbers. Strange, isn't it?",
                           "Bits gather into bytes, and bytes become letters. Answer my questions and the archive is yours to explore.",
                           "Splendid! Now you know how a story becomes numbers and back again."),
                "questions": [
                    q("How many bits are in one byte?", "8", ["4", "10", "16"],
                      "A byte is a group of 8 bits. It is the basic unit computers use to measure memory and storage."),
                    q("How can a computer store the letter 'A'?",
                      "As a number, using an agreed code such as ASCII or Unicode",
                      ["As a tiny picture carved into memory", "As the sound of the letter", "It stores the English name of the letter"],
                      "Character codes give every letter a number. In ASCII and Unicode, 'A' is 65, which is stored in binary as 01000001.",
                      "Medium"),
                    q("In ASCII the letter 'A' is code 65. What is the code for 'C'?", "67", ["66", "68", "99"],
                      "Capital letters have consecutive codes: A = 65, B = 66, C = 67."),
                    q("Roughly how many bytes are in one megabyte?", "About one million",
                      ["About one thousand", "About one billion", "Exactly one hundred"],
                      "A megabyte is 1,000,000 bytes (or 1,048,576 = 2^20 bytes in the binary convention, often called a mebibyte). A kilobyte is about a thousand, a gigabyte about a billion.",
                      "Medium"),
                ],
            },
        ],
        "final": {
            "title": "Trial of the Lumen Crystal",
            "description": "The village guardian tests everything you learned about bits and bytes.",
            "npc": npc("Guardian Elowen", "Keeper of the Lumen Crystal",
                       "The Lumen Crystal glows only for those who truly understand the language of light.",
                       "Pass my trial and the path to the Whispering Forest will open.",
                       "The crystal shines for you. The forest path is open, seeker!"),
            "questions": [
                q("What is the binary number 110 in decimal?", "6", ["5", "3", "110"],
                  "110 = 4 + 2 + 0 = 6.", "Medium"),
                q("What is the decimal number 9 written in binary?", "1001", ["1010", "0111", "1100"],
                  "9 = 8 + 1, so the 8s place and the 1s place are on: 1001.", "Medium"),
                q("How many different values can one byte represent?", "256", ["8", "255", "1024"],
                  "8 bits give 2^8 = 256 combinations, from 0 to 255. 255 is the largest value, but there are 256 values in total.",
                  "Medium"),
                q("What happens to the number of values you can represent when you add one more bit?", "It doubles",
                  ["It increases by one", "It increases by two", "It stays the same"],
                  "Every pattern can now end in 0 or 1, so the count doubles: n bits give 2^n values.", "Medium"),
                q("Which encoding was designed to represent characters from nearly all of the world's writing systems, including Arabic?",
                  "Unicode", ["ASCII", "Binary", "JPEG"],
                  "ASCII covers only 128 characters, mostly English. Unicode assigns numbers to characters from almost every script, including Arabic, Chinese and emoji.",
                  "Medium"),
            ],
        },
    },
    {
        "title": "Paths of Logic",
        "description": "The Whispering Forest is full of forks and gates. Learn the logic that lets computers make decisions.",
        "topics": ["Logic gates", "Boolean values", "AND / OR / NOT", "Conditions"],
        "missions": [
            {
                "title": "Gates of the Forest",
                "description": "The ranger's stone gates open only by the rules of logic.",
                "npc": npc("Sylva", "Forest Ranger",
                           "Shh... hear that? The trees whisper in true and false.",
                           "These old stone gates follow the rules of logic. Learn them and the forest will trust you.",
                           "The gates bow to you. You think like a circuit now!"),
                "questions": [
                    q("An AND gate outputs 1 when...", "Both inputs are 1",
                      ["At least one input is 1", "Both inputs are 0", "The inputs are different"],
                      "AND is strict: the output is 1 only if input A AND input B are both 1."),
                    q("An OR gate receives the inputs 0 and 1. What does it output?", "1", ["0", "2", "Nothing"],
                      "OR outputs 1 when at least one input is 1."),
                    q("What does a NOT gate do?", "It flips its input: 1 becomes 0 and 0 becomes 1",
                      ["It always outputs 0", "It adds its two inputs", "It stores a bit for later"],
                      "NOT (an inverter) has one input and outputs the opposite value."),
                    q("An XOR (exclusive OR) gate outputs 1 when...", "Exactly one of its two inputs is 1",
                      ["Both inputs are 1", "Both inputs are 0", "Always, no matter the inputs"],
                      "XOR is 'one or the other, but not both': 0 XOR 1 = 1, but 1 XOR 1 = 0.", "Medium"),
                ],
            },
            {
                "title": "The Fork in the Trail",
                "description": "Choose the right path using true-or-false reasoning.",
                "npc": npc("Bram", "Trail Guide",
                           "Lost? Every fork in this forest is a question with a true or false answer.",
                           "Answer my riddles of logic and you will never take a wrong turn again.",
                           "Ha! You read the trail like a map. Programs make choices the same way."),
                "questions": [
                    q("What is the value of (true AND false)?", "false", ["true", "both true and false", "an error"],
                      "AND needs both sides to be true. One side is false, so the result is false."),
                    q("What is the value of NOT (true OR false)?", "false", ["true", "both true and false", "it cannot be decided"],
                      "First, true OR false = true. Then NOT true = false.", "Medium"),
                    q("A gate opens if you have a key OR know the password. You have no key but know the password. Does it open?",
                      "Yes, because OR needs only one condition to be true",
                      ["No, because you need both", "No, because you have no key", "Only if you also have a map"],
                      "With OR, a single true condition makes the whole expression true."),
                    q("Which expression is true only when x is between 1 and 10 (including 1 and 10)?",
                      "x >= 1 AND x <= 10", ["x >= 1 OR x <= 10", "x < 1 AND x > 10", "NOT (x >= 1)"],
                      "Both limits must hold, so we need AND. With OR, every number would pass, and no number is both below 1 and above 10.",
                      "Medium"),
                ],
            },
        ],
        "final": {
            "title": "Trial of the Ancient Oak",
            "description": "The forest guardian tests your mastery of logic.",
            "npc": npc("Guardian Thorne", "Voice of the Ancient Oak",
                       "The Ancient Oak has seen ten thousand travelers. Few understood its logic.",
                       "Answer truly and the way to Silverstream Crossing will open.",
                       "The oak's roots part for you. Silverstream Crossing awaits!"),
            "questions": [
                q("A NAND gate outputs 0 only when...", "Both inputs are 1",
                  ["Both inputs are 0", "The inputs are different", "Never"],
                  "NAND means NOT AND: it outputs the opposite of AND. AND gives 1 only for (1, 1), so NAND gives 0 only for (1, 1).",
                  "Medium"),
                q("How many rows does the truth table of a gate with 3 inputs have?", "8", ["3", "6", "9"],
                  "Each row is one combination of inputs. 3 inputs give 2^3 = 8 combinations.", "Medium"),
                q("According to De Morgan's law, NOT (A AND B) is equal to...", "(NOT A) OR (NOT B)",
                  ["(NOT A) AND (NOT B)", "A OR B", "(NOT A) AND B"],
                  "'Not both' means at least one is false. De Morgan's law swaps AND for OR when you push the NOT inside.",
                  "Hard"),
                q("What is 1 XOR 1?", "0", ["1", "2", "11"],
                  "XOR outputs 1 only when the inputs differ. Both are 1, so the output is 0.", "Medium"),
                q("Why is the NAND gate called 'universal'?", "Any other logic gate can be built from NAND gates alone",
                  ["It works in every country", "It is the fastest gate", "It needs no electricity"],
                  "NOT, AND, OR and every other gate can be built by combining NAND gates, so a whole computer could in principle be made of them.",
                  "Hard"),
            ],
        },
    },
    {
        "title": "Flow of Programs",
        "description": "At Silverstream Crossing the water always follows its course. Learn how programs flow: step by step, through choices and loops.",
        "topics": ["Algorithms", "Variables", "Loops", "Conditions", "Searching"],
        "missions": [
            {
                "title": "Recipe of the River",
                "description": "The ferry keeper's crossing only works if every step happens in order.",
                "npc": npc("Nell", "Ferry Keeper",
                           "Untie, push, row, tie. Do it in the wrong order and you end up in the water!",
                           "Programs are recipes, just like my crossing. Show me you understand step-by-step thinking.",
                           "Perfect order, perfect crossing. You'd make a fine programmer."),
                "questions": [
                    q("What is an algorithm?", "A precise, step-by-step set of instructions for solving a problem",
                      ["A type of computer hardware", "A programming language", "A random guess"],
                      "An algorithm is a clear sequence of steps, like a recipe. Programs are algorithms written in a language a computer can run."),
                    q("Why does the order of steps matter in an algorithm?",
                      "Steps run in sequence, so changing the order can change the result",
                      ["It doesn't: computers reorder the steps automatically", "Only the first step matters", "Order only matters in math lessons"],
                      "Computers follow instructions exactly, in order. Putting on shoes before socks gives a very different result!"),
                    q("A program runs: x = 5, then x = x + 3, then x = x * 2. What is x at the end?", "16", ["13", "11", "10"],
                      "Step by step: x starts at 5, becomes 5 + 3 = 8, then 8 x 2 = 16.", "Medium"),
                    q("What is a variable in a program?", "A named storage place that holds a value which can change",
                      ["A mistake in the code", "A number that can never change", "A kind of loop"],
                      "A variable is like a labelled box: the program can put a value in it, read it and replace it later."),
                ],
            },
            {
                "title": "Loops of the Water Wheel",
                "description": "The mill's water wheel turns again and again: a perfect loop.",
                "npc": npc("Dario", "Mill Engineer",
                           "Round and round goes the wheel. It never gets bored, and neither does a computer!",
                           "Repeating work is what loops are for. Help me check my wheel's logic.",
                           "The wheel spins true! Loops save programmers from writing the same line a thousand times."),
                "questions": [
                    q("What is a loop in programming?", "A structure that repeats a block of instructions",
                      ["A cable connecting two computers", "A list of variables", "A program that has crashed"],
                      "Loops repeat instructions, either a set number of times or while a condition stays true."),
                    q("How many times is 'splash' printed?  repeat for i from 1 to 4: print 'splash'", "4", ["3", "5", "1"],
                      "The loop runs once for each value of i: 1, 2, 3 and 4, so four times."),
                    q("total = 0, then for each i in 1, 2, 3: total = total + i. What is total at the end?", "6", ["3", "5", "123"],
                      "total goes 0 -> 1 -> 3 -> 6. The loop adds each number to the running total.", "Medium"),
                    q("water starts at 5, then: while water > 0: water = water + 1. What happens?",
                      "It never stops, because water never reaches 0 (an infinite loop)",
                      ["It runs 5 times", "It never runs at all", "It runs exactly once"],
                      "The condition water > 0 stays true forever because water only grows. A loop must move toward its stopping condition.",
                      "Medium"),
                ],
            },
        ],
        "final": {
            "title": "Trial of the Silver Bridge",
            "description": "The bridge guardian tests how well you can follow and design program flow.",
            "npc": npc("Guardian Rhea", "Warden of the Silver Bridge",
                       "The Silver Bridge carries only those whose thoughts flow clearly.",
                       "Pass my trial and the road to the Astral Academy will open.",
                       "Your logic flows like the river. Cross, scholar: the Academy awaits!"),
            "questions": [
                q("What does an if/else statement let a program do?", "Choose between actions based on a condition",
                  ["Repeat instructions forever", "Store text in a file", "Connect to the internet"],
                  "if/else checks a condition: when it is true, one block runs; otherwise, the else block runs."),
                q("You search an unsorted list of 100 items one by one (linear search). In the worst case, how many items do you check?",
                  "100", ["1", "10", "50"],
                  "In the worst case the item is last or missing, so you must look at all 100 items.", "Medium"),
                q("Binary search only works if the list is...", "Sorted", ["Short", "Made only of numbers", "Unsorted"],
                  "Binary search looks at the middle and throws away the half that cannot contain the target. That only works when the list is in order.",
                  "Medium"),
                q("At most about how many comparisons does binary search need for a sorted list of 1,000 items?",
                  "About 10", ["About 100", "About 500", "About 1,000"],
                  "Each comparison halves the list: 1000 -> 500 -> 250 -> ... -> 1 takes about 10 steps, since 2^10 = 1024.",
                  "Hard"),
                q("In programming, what is a 'bug'?", "A mistake in a program that makes it behave incorrectly",
                  ["A virus that infects the keyboard", "A very fast program", "A comment written in the code"],
                  "Bugs are errors in a program's logic or code. Finding and fixing them is called debugging."),
            ],
        },
    },
    {
        "title": "The Great Network",
        "description": "From the Astral Academy, messages travel across the whole realm. Learn how the internet carries data and how to keep it safe.",
        "topics": ["The internet", "Packets", "IP and DNS", "Encryption", "Online safety"],
        "missions": [
            {
                "title": "Messengers of the Academy",
                "description": "Professor Lyra's messages cross the realm in tiny pieces.",
                "npc": npc("Professor Lyra", "Network Scholar",
                           "Welcome to the Academy! Right now, thousands of tiny messages are flying over our heads.",
                           "Do you know how a message finds its way across the world? Let's find out together.",
                           "Excellent! You understand the network better than most first-year students."),
                "questions": [
                    q("What is the internet?", "A global network of interconnected computer networks",
                      ["A single giant computer", "Exactly the same thing as a website", "An app installed on your phone"],
                      "The internet links millions of networks together. The World Wide Web is just one service that runs on top of it."),
                    q("Data sent over the internet is split into small pieces called...", "Packets",
                      ["Atoms", "Pixels", "Folders"],
                      "Messages are broken into packets. Each packet travels on its own and they are put back together at the destination."),
                    q("What is an IP address used for?", "Identifying a device on a network so data can be delivered to it",
                      ["Storing a website's password", "Measuring internet speed", "Naming a Wi-Fi network"],
                      "Like a postal address, an IP address tells the network where packets should be delivered.", "Medium"),
                    q("What does DNS do?", "It translates domain names like example.com into IP addresses",
                      ["It encrypts every message", "It speeds up the processor", "It removes viruses"],
                      "DNS (Domain Name System) is like the internet's phone book: it turns names people remember into the numeric addresses computers use.",
                      "Medium"),
                ],
            },
            {
                "title": "Wards and Ciphers",
                "description": "The Academy sentinel guards its secrets with strong wards.",
                "npc": npc("Kael", "Academy Sentinel",
                           "Halt! Every network needs guardians, and every guardian needs wisdom.",
                           "Show me you know how to protect secrets and spot tricksters.",
                           "Well done. With knowledge like that, tricksters will find no way past you."),
                "questions": [
                    q("Which password is the strongest?", "A long, unusual passphrase like river-lantern-quiet-seven-oak",
                      ["password123", "Your date of birth", "12345678"],
                      "Length and unpredictability make passwords hard to guess. Common words, simple patterns and personal facts are guessed first."),
                    q("What does encryption do?", "It scrambles data so only someone with the right key can read it",
                      ["It deletes data permanently", "It makes files smaller", "It speeds up downloads"],
                      "Encryption turns readable data into unreadable ciphertext. Only someone with the correct key can turn it back."),
                    q("What does the 'S' in HTTPS tell you?", "The connection is secured with encryption",
                      ["The website is small", "The website is a search engine", "The page loads slowly"],
                      "HTTPS is HTTP sent over an encrypted (TLS) connection, so others on the network cannot read or alter the data in transit.",
                      "Medium"),
                    q("A message says: 'Your account is locked! Click this link and type your password now.' What is it most likely to be?",
                      "A phishing attempt", ["A normal security update", "A firewall", "A file compression tool"],
                      "Phishing messages create urgency to trick you into giving away passwords. Go to the real website yourself instead of clicking the link.",
                      "Medium"),
                ],
            },
        ],
        "final": {
            "title": "Trial of the Star Tower",
            "description": "The Academy guardian tests your knowledge of networks and security.",
            "npc": npc("Guardian Orion", "Keeper of the Star Tower",
                       "From the Star Tower I watch every message that crosses the realm.",
                       "Pass my trial and the Temple of Echoes will open to you.",
                       "The stars align for you. Go now: the Temple of Echoes awaits!"),
            "questions": [
                q("What is the main job of a router?", "Forwarding packets between networks toward their destination",
                  ["Storing websites", "Displaying web pages", "Charging devices"],
                  "Routers read each packet's destination address and pass it along the next step of its journey.", "Medium"),
                q("Why can packets from the same message arrive out of order?", "They can travel different routes across the network",
                  ["The sender shuffles them on purpose", "Packets always arrive in order", "Cables reverse the data"],
                  "Each packet is routed separately, so some take faster paths than others. The receiver reassembles them in the right order.",
                  "Medium"),
                q("Which protocol makes sure data arrives complete and in order, resending lost packets?", "TCP",
                  ["DNS", "HTML", "JPEG"],
                  "TCP (Transmission Control Protocol) numbers the packets, confirms what arrived and resends anything that was lost.",
                  "Hard"),
                q("How does two-factor authentication improve security?",
                  "It requires a second proof of identity, like a code on your phone, as well as your password",
                  ["It makes your password twice as long", "It logs you in on two computers", "It sends your password twice"],
                  "Even if someone steals your password, they still need the second factor, such as your phone, to get in.",
                  "Medium"),
                q("In public-key cryptography, which key can you safely share with everyone?", "The public key",
                  ["The private key", "Both keys", "Neither key"],
                  "Anyone can use your public key to encrypt a message to you, but only your secret private key can decrypt it.",
                  "Hard"),
            ],
        },
    },
    {
        "title": "Minds of Machines",
        "description": "Deep in the Temple of Echoes, machines learn from what they hear. Discover how artificial intelligence learns, and how to use it wisely.",
        "topics": ["Artificial intelligence", "Machine learning", "Training data", "Bias", "Using AI responsibly"],
        "missions": [
            {
                "title": "Echoes of Learning",
                "description": "The temple's echoes learn from every voice. Discover how machines learn.",
                "npc": npc("Oracle Sena", "Temple Keeper",
                           "Listen... the temple remembers every voice and learns from it.",
                           "Machines can learn too, but not the way you might think. Shall we explore how?",
                           "You hear the echoes clearly. Machine learning holds few mysteries for you now."),
                "questions": [
                    q("What is machine learning?", "A way for computers to learn patterns from data instead of following only hand-written rules",
                      ["Teaching robots how to walk", "Repairing broken machines", "Memorizing the entire internet"],
                      "In machine learning, a program improves at a task by finding patterns in example data."),
                    q("In supervised learning, the training data contains...", "Examples paired with the correct answers (labels)",
                      ["No information at all", "Only the final answers", "Only random noise"],
                      "Supervised learning shows the model inputs together with the right outputs, such as photos labelled 'cat' or 'dog'.",
                      "Medium"),
                    q("Why should a model be tested on data it did not see during training?",
                      "To check that it works on new examples instead of just memorizing",
                      ["To make training faster", "Because training data is deleted afterwards", "Testing is not necessary"],
                      "A model can score perfectly on examples it memorized. Only new data shows whether it really learned the pattern.",
                      "Medium"),
                    q("A model does very well on its training data but poorly on new data. This is called...", "Overfitting",
                      ["Underfitting", "Compiling", "Encrypting"],
                      "Overfitting means the model learned the training examples too closely, including their noise, and does not generalize.",
                      "Hard"),
                ],
            },
            {
                "title": "The Fair Mirror",
                "description": "A mirror that reflects only what it was shown. Learn about bias and wise use of AI.",
                "npc": npc("Brother Ilan", "Keeper of Echoes",
                           "This mirror shows only what it has seen before. Is that fair to everyone who looks into it?",
                           "AI reflects the data it learns from. Help me understand when that becomes a problem.",
                           "Wise answers. Powerful tools need thoughtful people to use them well."),
                "questions": [
                    q("A face-recognition model was trained mostly on photos of one group of people. What problem is likely?",
                      "It may be less accurate for other groups (bias)",
                      ["It will run faster", "It will work equally well for everyone", "It will refuse to run"],
                      "Models learn from their data. If some groups are missing or rare in the data, the model often performs worse for them.",
                      "Medium"),
                    q("An AI chatbot gives you a very confident answer to an important question. What is the wise thing to do?",
                      "Check it against reliable sources, because AI can make mistakes",
                      ["Always trust it", "Never use AI for anything", "Ask again until it agrees with you"],
                      "AI systems can produce answers that sound sure but are wrong. Verify important facts with trustworthy sources."),
                    q("What does a neural network adjust while it trains?", "Its weights: numbers that control how inputs become outputs",
                      ["Its hardware parts", "A list of every possible answer", "The programmer's thoughts"],
                      "Training nudges millions of weights so the network's outputs get closer to the correct answers.", "Medium"),
                    q("Which of these is an example of AI in everyday life?", "A spam filter that learns to recognize junk email",
                      ["A light switch", "A paper map", "A calculator adding two numbers"],
                      "Spam filters learn patterns from many emails to predict which new ones are junk. A calculator just follows fixed rules."),
                ],
            },
        ],
        "final": {
            "title": "Trial of the Echoing Temple",
            "description": "The final guardian tests what you have learned about thinking machines.",
            "npc": npc("Guardian Aurelia", "Voice of the Temple",
                       "You have come far, seeker. The temple's final echo awaits your answers.",
                       "Show me that you understand the minds of machines, and how to use them wisely.",
                       "The temple sings your name! You have learned how computers think. The realm is yours to explore."),
            "questions": [
                q("What is the data used to teach a model called?", "Training data",
                  ["Output data", "Source code", "A firewall"],
                  "Training data is the set of examples a model learns patterns from."),
                q("A spam filter sorts email into 'spam' or 'not spam'. This kind of task is called...", "Classification",
                  ["Encryption", "Compression", "Routing"],
                  "Classification means putting each input into one of several categories.", "Medium"),
                q("Why does 'garbage in, garbage out' matter for AI?",
                  "A model trained on poor or biased data will give poor or biased results",
                  ["Computers delete bad data automatically", "It only applies to recycling robots", "More data is always better, whatever its quality"],
                  "A model can only be as good as the data it learns from. Data quality matters as much as quantity.", "Medium"),
                q("The Turing test, proposed by Alan Turing in 1950, asks whether...",
                  "A machine's conversation can be indistinguishable from a human's",
                  ["A computer can do arithmetic faster than a person", "A robot can walk on two legs", "A program has no bugs"],
                  "In Turing's 'imitation game', a judge chats with a human and a machine. If the judge cannot reliably tell which is which, the machine passes.",
                  "Medium"),
                q("Which statement about today's AI is most accurate?",
                  "It finds patterns in data and can be very useful, but it can still make mistakes",
                  ["It is always correct", "It understands everything exactly as a human does", "It can learn without any data"],
                  "Modern AI is powerful at recognizing and generating patterns, but it can be wrong or biased, so people should use it thoughtfully.",
                  "Medium"),
            ],
        },
    },
]


def build():
    counter = 0

    def question(raw):
        nonlocal counter
        # Deterministic, varied placement of the correct answer.
        pos = (counter * 7 + 1) % 4
        counter += 1
        options = list(raw["wrong"])
        options.insert(pos, raw["correct"])
        return {
            "question": raw["text"],
            "options": options,
            "correctAnswerIndex": pos,
            "explanation": raw["explanation"],
            "difficulty": raw["difficulty"],
            "xpReward": XP[raw["difficulty"]],
        }

    def mission(raw, mid):
        m = {"title": raw["title"], "description": raw["description"], "npc": raw["npc"],
             "questions": [question(x) for x in raw["questions"]]}
        if mid is not None:
            m = {"id": mid, **m}
        return m

    levels = []
    for li, raw in enumerate(LEVELS, start=1):
        levels.append({
            "id": li,
            "title": raw["title"],
            "description": raw["description"],
            "topics": raw["topics"],
            "missions": [mission(m, mi) for mi, m in enumerate(raw["missions"], start=1)],
            "finalChallenge": mission(raw["final"], None),
        })

    return {
        "id": "00000000-0000-4000-8000-000000000001",
        "schemaVersion": 1,
        "title": "How Computers Think",
        "subject": "Computer Science Fundamentals",
        "difficulty": "Easy",
        "description": "A journey through the realm of Lumenor that reveals how computers work: from single bits of light to logic, programs, networks and learning machines.",
        "language": "English",
        "currentKnowledge": "Beginner",
        "targetLevel": "Intermediate",
        "source": "starter",
        "createdAt": "2026-01-01T00:00:00Z",
        "learningObjectives": [
            "Represent numbers and text in binary",
            "Evaluate logic gates and Boolean expressions",
            "Trace algorithms with variables, conditions and loops",
            "Explain how data travels across the internet and how it is protected",
            "Describe how machine learning works and use AI responsibly",
        ],
        "levels": levels,
    }


def main():
    adv = build()
    total = sum(len(m["questions"]) for l in adv["levels"] for m in l["missions"] + [l["finalChallenge"]])
    text = json.dumps(adv, ensure_ascii=False, indent=2) + "\n"
    json_path = os.path.join(ROOT, "Assets", "Resources", "Knowverse", "StarterAdventure.json")
    with open(json_path, "w", encoding="utf-8") as f:
        f.write(text)
    print("wrote", os.path.relpath(json_path, ROOT))

    compact = json.dumps(adv, ensure_ascii=False, separators=(",", ":"))
    assert "$kvjson$" not in compact
    sql = (
        "-- GENERATED by Tools/Content/starter_adventure.py - edit that file, not this one.\n"
        "-- Built-in public adventure \"How Computers Think\" so the server can grade it like any other adventure.\n"
        f"select public.kv_store_adventure(null, $kvjson${compact}$kvjson$::jsonb, true, '{adv['id']}'::uuid);\n"
    )
    sql_path = os.path.join(ROOT, "Backend", "supabase", "migrations", "20261220000003_knowverse_starter_adventure.sql")
    with open(sql_path, "w", encoding="utf-8") as f:
        f.write(sql)
    print("wrote", os.path.relpath(sql_path, ROOT))
    print(f"{len(adv['levels'])} levels, {total} questions")
    return 0


if __name__ == "__main__":
    sys.exit(main())
