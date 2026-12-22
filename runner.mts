#!/usr/bin/env node --use-strict --stack-size=4096 --max-old-space-size=16000 --single-threaded
import { parse } from "node-html-parser";
import { mkdir, readFile, rm, statfs, writeFile } from "node:fs/promises";
import { parseArgs, styleText } from "node:util";
import OpenAI from "openai";

import { cachedRead, cachedReadJson, memoize } from "./src/utils/utility.mts";

type JSONScalar = string | number | bigint | boolean | null;

export type Puzzle = {
  name: `Example ${number}` | "Main input";
  input: string;
  outputPart1?: JSONScalar;
  outputPart2?: JSONScalar;
};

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

const summarize = (html: string) => ({
  parts: parse(html, { blockTextElements: { code: true } }).querySelectorAll("article.day-desc")
    .length,
  answers: html.match(/Your puzzle answer was/g)?.length ?? 0,
});

/**
 * Refresh the cached pages and inputs.
 *
 * If the cached description is incomplete (part 2 not unlocked when previously cached, or answers
 * not yet recorded), they will be re-fetched ot recomputed.
 */
const refreshCache = async (year: number, problem: number) => {
  const dir = `.cache/${year}/${problem}`;
  let cached: string;
  try {
    cached = await readFile(`${dir}/problem.html`, "utf-8");
  } catch {
    return; // Nothing cached, so everything will be fetched fresh anyway
  }

  const before = summarize(cached);
  if (before.parts >= 2 && before.answers >= 2) {
    return;
  }

  const fresh = await fetch(`https://adventofcode.com/${year}/day/${problem}`);
  const after = summarize(fresh);
  if (after.parts === before.parts && after.answers === before.answers) {
    return;
  }

  await writeFile(`${dir}/problem.html`, fresh);
  if (after.parts !== before.parts) {
    await rm(`${dir}/examples.json`, { force: true });
  }
  if (after.answers !== before.answers) {
    await rm(`${dir}/main.json`, { force: true });
  }
};

const inputData = async (year: number, problem: number): Promise<Puzzle> => {
  return await cachedReadJson<Puzzle>(`${year}/${problem}/main.json`, async () => {
    const elements = await puzzleParts(year, problem);

    const results: string[] = [];
    for (const element of elements) {
      for (const code of element.querySelectorAll("p code")) {
        if (code.parentNode?.textContent?.includes("Your puzzle answer was")) {
          results.push(code.text.trim());
        }
      }
    }

    return {
      name: "Main input",
      input: await fetch(`https://adventofcode.com/${year}/day/${problem}/input`),
      outputPart1: results[0],
      outputPart2: results[1],
    };
  });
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

const fetchExamples = async (year: number, problem: number): Promise<Puzzle[]> => {
  const puzzles = await cachedReadJson<Puzzle[]>(`${year}/${problem}/examples.json`, async () => {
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
    return JSON.parse(sanitized) as Puzzle[];
  });

  return puzzles.map((v, index) => ({
    ...v,
    name: v.name || `Example ${index + 1}`,
  }));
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

  // TODO this should be a last resort. We can automate this by setting up the runner script to submit the result
  //    (since we have the cookie) and then can just re-run the script to get the examples and input data.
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
  }

  const puzzles = await fetchExamples(year, problem);
  puzzles.push(await inputData(year, problem));

  if (!mod) {
    process.exit(1);
  }

  const results = puzzles.map((puzzle) => {
    if (values["only-examples"] && puzzle.name === "Main input") {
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

const emojiForResult = (result: unknown, expected: JSONScalar | undefined): "✅" | "❌" | "❓" => {
  if (expected == null) {
    if (result == null) {
      return "✅";
    }
    return "❓";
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

// First argument: path to node
// Second argument: path to this script
main(process.argv.slice(2));
