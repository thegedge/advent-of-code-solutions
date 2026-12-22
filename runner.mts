#!/usr/bin/env node --use-strict --stack-size=4096 --max-old-space-size=16000 --single-threaded
import { parse } from "node-html-parser";
import { mkdir, readFile, rm, statfs, writeFile } from "node:fs/promises";
import { parseArgs, styleText } from "node:util";
import OpenAI from "openai";

import { cachedRead, memoize } from "./src/utils/utility.mts";

type JSONScalar = string | number | bigint | boolean | null;

export type Puzzle = {
  name: `Example ${number}` | "Main input";
  /** Tags the main puzzle input (as opposed to an example). */
  main?: boolean;
  input: string;
  outputPart1?: JSONScalar;
  outputPart2?: JSONScalar;
};

/** A puzzle as stored in `problems.json`, where the name is optional. */
type StoredPuzzle = Omit<Puzzle, "name"> & { name?: Puzzle["name"] };

const SCHEMA_REF = "../../../schemas/puzzle.schema.json";

const SYSTEM_PROMPT = `
  You extract example inputs and expected outputs from Advent of Code puzzle descriptions.
  The user will provide the Part number (1 or 2) and the puzzle text.

  Rules:
  - Copy example inputs verbatim from pre/code elements, preserving exact leading spaces and \n newlines.
  - Keep separate code blocks as separate examples
  - Convert textual numbers to actual numbers. For example, "one" becomes "1".
  - If no expected answer is stated for an example in the provided part, set it to null.
  - Extract only the final expected answer for the given part as "outputPart1" or "outputPart2" (strip formatting/tags, return just the value).
  - Do not invent or calculate missing outputs. Output JSON only, with no markdown fences or commentary.

  Example:
  User:
  Part 1:

  \`\`\`html
  <p>For example, suppose you have the following list of numbers which produce a sum of 142:</p>
  <pre><code>example
  input</code></pre>
  \`\`\`

  Assistant:
  [{"input":example\ninput","outputPart1":"142","outputPart2":null}]
`
  .trim()
  .replaceAll(/^  /gm, "");

const fetch = async (url: string) => {
  if (!process.env.COOKIE) {
    // You can't fetch inputs without a cookie, so grab this from your browse (session=...)
    throw new Error("COOKIE environment variable is not set");
  }

  const result = await globalThis.fetch(url, {
    headers: { Cookie: process.env.COOKIE || "" },
  });
  if (!result.ok) {
    throw new Error(`Fetching ${url} failed: ${result.status} ${result.statusText}`);
  }

  const text = await result.text();
  return text.replace(/^\n|\n$/, "");
};

const puzzleParts = memoize(async (year: number, problem: number) => {
  const result = await cachedRead(
    `${year}/${problem}/problem.html`,
    async () => await fetch(`https://adventofcode.com/${year}/day/${problem}`),
  );

  // Parse into a DOM and pull out the main sections
  const dom = parse(result, { blockTextElements: { code: true } });
  return dom.querySelectorAll("article.day-desc");
});

const extractAnswers = (html: string) =>
  parse(html, { blockTextElements: { code: true } })
    .querySelectorAll("p")
    .filter((paragraph) => paragraph.textContent.includes("Your puzzle answer was"))
    .flatMap((paragraph) => paragraph.querySelectorAll("code").map((code) => code.text.trim()));

const isBlank = (value: JSONScalar | undefined) => value == null || value === "";
const isIncomplete = (puzzle: StoredPuzzle) =>
  isBlank(puzzle.outputPart1) || isBlank(puzzle.outputPart2);

/** How much of the puzzle the cached page covers: the unlocked parts and the recorded answers. */
const summarize = (html: string) => ({
  parts: parse(html, { blockTextElements: { code: true } }).querySelectorAll("article.day-desc")
    .length,
  answers: html.match(/Your puzzle answer was/g)?.length ?? 0,
});

const readProblems = async (dir: string) => {
  const stored = await readJsonIfPresent<{ $schema?: string; problems: StoredPuzzle[] }>(
    `${dir}/problems.json`,
  );
  return { problems: stored?.problems ?? [], schema: stored?.$schema };
};

const readJsonIfPresent = async <T,>(path: string): Promise<T | undefined> => {
  try {
    return JSON.parse(await readFile(path, "utf-8")) as T;
  } catch {
    return undefined;
  }
};

const writeJson = async (path: string, value: unknown) => {
  await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2));
};

const mergeExamples = (existing: StoredPuzzle[], generated: StoredPuzzle[]): StoredPuzzle[] => {
  const merged = existing.map((puzzle) => {
    const match = generated.find((candidate) => candidate.input === puzzle.input);
    return match
      ? {
          ...puzzle,
          outputPart1: isBlank(puzzle.outputPart1) ? match.outputPart1 : puzzle.outputPart1,
          outputPart2: isBlank(puzzle.outputPart2) ? match.outputPart2 : puzzle.outputPart2,
        }
      : puzzle;
  });

  const added = generated.filter(
    (candidate) => !existing.some((puzzle) => puzzle.input === candidate.input),
  );
  return [...merged, ...added];
};

const importProblem = async (year: number, problem: number) => {
  for (const extension of ["mts", "mjs"]) {
    try {
      const mod = await import(`./src/${year}/${problem}.${extension}`);
      if (mod.solvePart1 && mod.solvePart2) {
        return {
          solvePart1: mod.solvePart1,
          solvePart2: mod.solvePart2,
          inputMapper: mod.inputMapper,
        } as {
          solvePart1: (input: unknown, name: string) => string;
          solvePart2: (input: unknown, name: string) => string;
          inputMapper: (input: string, name: string) => unknown;
        };
      }
    } catch (error) {
      if (String(error).includes("ERR_MODULE_NOT_FOUND")) {
        return null;
      }

      throw error;
    }
  }
};

const generateExamples = async (year: number, problem: number): Promise<StoredPuzzle[]> => {
  {
    const client = new OpenAI({
      baseURL: "http://127.0.0.1:8080/v1",
      apiKey: "llama-swap",
    });

    const elements = await puzzleParts(year, problem);

    const response = await client.chat.completions.create({
      model: "simple",
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "examples",
          strict: true,
          schema: {
            type: "array",
            items: {
              type: "object",
              properties: {
                input: {
                  type: "string",
                  minLength: 1,
                },
                outputPart1: { type: ["string", "null"] },
                outputPart2: { type: ["string", "null"] },
              },
              required: ["input", "outputPart1", "outputPart2"],
              additionalProperties: false,
            },
          },
        },
      },
      reasoning_effort: "high",
      temperature: 0.0,
      seed: 123,
      max_tokens: 4096,
      frequency_penalty: 0,
      presence_penalty: 0,
      // @ts-expect-error - using llama.cpp extension fields not found in OpenAI TS types
      repeat_penalty: 1.0,
      messages: [
        {
          role: "system",
          content: SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: elements
            .map((e, index) =>
              `
                  Part ${index + 1}:

                  \`\`\`html
                  ${e.innerHTML}
                  \`\`\`
                `
                .trim()
                .replaceAll(/^\s+/gm, ""),
            )
            .join("\n\n"),
        },
      ],
      stream: true,
    });

    const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
    let value = 0;
    process.stdout.write("\x1b[?25lFetching examples from the AI assistant  ");
    const interval = setInterval(() => {
      value = (value + 1) % frames.length;
      process.stdout.write(`\b${frames[value]}`);
    }, 100);

    let content = "";
    try {
      for await (const chunk of response) {
        const chunkContent = chunk.choices[0]?.delta?.content;
        if (chunkContent) {
          content += chunkContent;
        }
      }
    } finally {
      process.stdout.write("\x1b[?25h");
      clearInterval(interval);
    }

    if (!content) {
      return [];
    }

    const withoutThinking = content.replaceAll(/<think>[\s\S]*?<\/think>\s*/g, "");
    const sanitized = withoutThinking.slice(
      withoutThinking.indexOf("["),
      withoutThinking.lastIndexOf("]") + 1,
    );
    return JSON.parse(sanitized) as StoredPuzzle[];
  }
};

const refreshCache = async (year: number, problem: number) => {
  const dir = `.cache/${year}/${problem}`;
  const htmlPath = `${dir}/problem.html`;

  const stored = await readProblems(dir);
  let problems = stored.problems;
  if (!problems.some((puzzle) => puzzle.main)) {
    const input = await fetch(`https://adventofcode.com/${year}/day/${problem}/input`);
    problems = [...problems, { name: "Main input", main: true, input }];
  }

  const fillMain = (page: string) => {
    const [answer1, answer2] = extractAnswers(page);
    problems = problems.map((puzzle) =>
      puzzle.main
        ? {
            ...puzzle,
            outputPart1: isBlank(puzzle.outputPart1) ? answer1 : puzzle.outputPart1,
            outputPart2: isBlank(puzzle.outputPart2) ? answer2 : puzzle.outputPart2,
          }
        : puzzle,
    );
  };

  let html = await readFile(htmlPath, "utf-8").catch(() => undefined);
  if (html !== undefined) {
    // If we're lucky, we already have what we need in the existing HTML
    fillMain(html);
  }

  const before = html ? summarize(html) : { parts: 0, answers: 0 };
  const examplesStale =
    before.parts < 2 && problems.some((puzzle) => !puzzle.main && isIncomplete(puzzle));
  const mainStale =
    problems.some((puzzle) => puzzle.main && isIncomplete(puzzle)) && before.answers < 2;

  if (examplesStale || mainStale) {
    let partsChanged = false;
    if (before !== undefined || mainStale) {
      const fresh = await fetch(`https://adventofcode.com/${year}/day/${problem}`);
      if (fresh !== html) {
        await mkdir(dir, { recursive: true });
        await writeFile(htmlPath, fresh);
      }
      html = fresh;
      fillMain(html);

      partsChanged = summarize(fresh).parts !== before.parts;
    }

    const hasExamples = problems.some((puzzle) => !puzzle.main);
    if (!hasExamples || (examplesStale && partsChanged)) {
      problems = mergeExamples(problems, await generateExamples(year, problem));
    }
  }

  const changed =
    stored.schema !== SCHEMA_REF || JSON.stringify(problems) !== JSON.stringify(stored.problems);
  if (changed) {
    await writeJson(`${dir}/problems.json`, { $schema: SCHEMA_REF, problems });
  }
};

const loadPuzzles = async (year: number, problem: number): Promise<Puzzle[]> => {
  const { problems } = await readProblems(`.cache/${year}/${problem}`);
  const examples = problems
    .filter((puzzle) => !puzzle.main)
    .map((puzzle, index): Puzzle => ({ ...puzzle, name: puzzle.name || `Example ${index + 1}` }));
  const mains = problems
    .filter((puzzle) => puzzle.main)
    .map((puzzle): Puzzle => ({ ...puzzle, name: "Main input" }));
  return [...examples, ...mains];
};

const createProblemModule = async (year: number, problem: number) => {
  const dir = `./src/${year}`;
  const path = `${dir}/${problem}.mts`;

  try {
    await statfs(path);
    return; // stat throws if the file doesn't exist, so if we get here, we bail
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code !== "ENOENT") {
      throw error;
    }

    // We're good to go, the file doesn't exist!
  }

  await mkdir(dir, { recursive: true });
  await writeFile(
    path,
    `
export const inputMapper = (input: string) => {
  // Change this if you want to map the puzzle input to something more useful
  return input;
};

export const solvePart1 = (input: ReturnType<typeof inputMapper>) => {
  // Solve me
};

export const solvePart2 = (input: ReturnType<typeof inputMapper>) => {
  // Solve me
};
    `.trim(),
  );
  console.log(`✅ Created new problem module at: ${path}`);
};

const main = async (argv: string[]) => {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true, // [year, problem #]
    options: {
      reload: {
        type: "boolean",
        short: "r",
        default: false,
        description: "Reload the problem description",
      },
      "only-examples": {
        type: "boolean",
        short: "e",
        default: false,
        description: "Only solve the examples",
      },
    },
  });

  const [year, problem] = positionals.map(Number);
  if (!year || !problem || Number.isNaN(year) || Number.isNaN(problem)) {
    console.error("Usage: runner <year> <problem #>");
    process.exit(1);
  }

  if (values.reload) {
    await rm(`.cache/${year}/${problem}`, { recursive: true, force: true });
  }
  await refreshCache(year, problem);

  const mod = await importProblem(year, problem);
  if (!mod) {
    console.error(
      "Could not find module with defined solvePart1 and solvePart2 exports. Creating one...",
    );
    await createProblemModule(year, problem);

    // Freshly created, so there's no solution yet, and no need to continue
    return;
  }

  const puzzles = await loadPuzzles(year, problem);
  const results = puzzles.map((puzzle) => {
    if (values["only-examples"] && puzzle.main) {
      return null;
    }

    const mappedInput = mod.inputMapper?.(puzzle.input, puzzle.name) ?? puzzle.input;
    return {
      puzzle,
      part1:
        puzzle.outputPart1 === null
          ? null
          : measure(() => mod.solvePart1(mappedInput, puzzle.name)),
      part2:
        puzzle.outputPart2 === null
          ? null
          : measure(() => mod.solvePart2(mappedInput, puzzle.name)),
    };
  });

  for (const result of results) {
    if (!result) {
      continue;
    }

    const { puzzle, part1, part2 } = result;
    console.log(`-- ${puzzle.name} -------------------------\n`);

    for (const [label, part, expected] of [
      ["Part 1", part1, puzzle.outputPart1],
      ["Part 2", part2, puzzle.outputPart2],
    ] as const) {
      if (!part) {
        continue;
      }

      const [value, duration] = part;
      console.log(
        emojiForResult(value, expected),
        styleText("dim", `${label} result:`),
        value instanceof Error ? styleText("red", value.stack || value.message) : String(value),
        styleText(["italic", "cyan"], `(${duration})`),
      );
    }

    console.log("\n");
  }
};

const measure = <T,>(fn: () => T): [result: T | Error, duration: string] => {
  const start = performance.now();
  let result: T | Error;
  try {
    result = fn();
  } catch (error) {
    result = error instanceof Error ? error : new Error(String(error));
  }
  const duration = performance.now() - start;

  let measurement: string;
  // `duration` is in milliseconds
  if (duration < 1) {
    measurement = `${(duration * 1000).toFixed(0)}µs`;
  } else if (duration >= 10_000) {
    measurement = `${(duration / 1000).toFixed(0)}s`;
  } else if (duration >= 1000) {
    measurement = `${(duration / 1000).toFixed(2)}s`;
  } else {
    measurement = `${duration.toFixed(0)}ms`;
  }

  return [result, measurement];
};

const emojiForResult = (
  result: unknown,
  expected: JSONScalar | undefined,
): "✅" | "❌" | "⚠️" | "⏳" => {
  if (result === undefined) {
    return "⏳";
  }

  if (expected == null) {
    return "⚠️";
  }

  let comparableExpected: unknown;
  switch (typeof result) {
    case "number":
      comparableExpected = Number(expected);
      break;
    case "bigint":
      comparableExpected = BigInt(expected);
      break;
    default:
      comparableExpected = expected;
  }

  return result === comparableExpected ? "✅" : "❌";
};

// Get rid of the first two arguments:
//  - First is path to node
//  - Second is path to this script
await main(process.argv.slice(2));
