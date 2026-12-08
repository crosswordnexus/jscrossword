import fs from "fs";
import path from "path";
import { parseArgs } from "util";
import { zipSync, strToU8 } from "fflate";
import JSCrossword from "../src/jscrossword.js";

const SUPPORTED_FORMATS = ["jpz", "ipuz"];

const USAGE = `Usage: xwconvert <input> [output] [options]

Convert a crossword puzzle from any readable format into a supported output format.

Supported input formats (auto-detected):
  .puz, .jpz, .ipuz, .vpuz, .cfp, .xd, .apz, .rg, .rgz

Supported output formats:
  jpz   Crossword Compiler XML (plain XML by default; pass --zip to compress)
  ipuz  iPUZ JSON

Options:
  -f, --format <fmt>     Output format (${SUPPORTED_FORMATS.join(", ")}).
                         Inferred from output filename extension if omitted.
  -o, --output <file>    Output file path (alternative to positional [output]).
                         Use "-" to write to stdout.
  -z, --zip              Compress JPZ output as a ZIP archive (jpz only).
  -p, --pretty           Pretty-print iPUZ JSON output (ipuz only).
      --locked <mode>    Locked .puz handling: allow, mask, bruteforce (default: allow).
      --mask-char <ch>   Mask character for --locked mask (default: X).
      --regular          Use regular (non-thorny) order for Rows Garden (.rg/.rgz) input.
  -h, --help             Show this help message.

Examples:
  xwconvert puzzle.puz puzzle.jpz
  xwconvert puzzle.puz puzzle.jpz --zip
  xwconvert puzzle.jpz puzzle.ipuz --pretty
  xwconvert puzzle.cfp -f ipuz
  xwconvert puzzle.puz -f jpz -o -
`;

function normalizeFormat(fmt) {
  if (!fmt) return null;
  const cleaned = fmt.trim().toLowerCase().replace(/^\./, "");
  return cleaned || null;
}

function warnLossy(xw, format) {
  const md = xw.metadata || {};

  if (md.locked && (!md.lockedHandling || md.lockedHandling === "allow")) {
    console.error(
      "Warning: Input .puz file is locked/scrambled. Use --locked mask or --locked bruteforce to handle locked solutions."
    );
  }

  if (format === "ipuz") {
    if (md.crossword_type === "rowsgarden") {
      console.error(
        "Warning: Rows Garden puzzles do not have a rectangular grid; iPUZ output will be lossy."
      );
    }
  } else if (format === "jpz") {
    if (md.crossword_type === "rowsgarden") {
      console.error(
        "Warning: Rows Garden puzzles do not have a rectangular grid; JPZ output will be lossy."
      );
    }
    if (md["puzzle-image"]) {
      console.error(
        "Warning: Top-level puzzle-image (VPuz) is not preserved in JPZ output."
      );
    }
  }
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        format: { type: "string", short: "f" },
        output: { type: "string", short: "o" },
        zip: { type: "boolean", short: "z", default: false },
        pretty: { type: "boolean", short: "p", default: false },
        locked: { type: "string", default: "allow" },
        "mask-char": { type: "string", default: "X" },
        regular: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    console.error(`Error: ${err.message}\n`);
    console.error(USAGE);
    process.exit(1);
  }

  const { values, positionals } = parsed;

  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }

  const infile = positionals[0];
  if (!infile) {
    console.error("Error: Missing input file.\n");
    console.error(USAGE);
    process.exit(1);
  }

  if (positionals.length > 2) {
    console.error(`Error: Unexpected extra arguments: ${positionals.slice(2).join(" ")}\n`);
    console.error(USAGE);
    process.exit(1);
  }

  if (positionals[1] && values.output) {
    console.error("Error: Specify output either positionally or via -o/--output, not both.");
    process.exit(1);
  }

  let outfile = values.output || positionals[1] || null;
  let format = normalizeFormat(values.format);

  if (!format && outfile && outfile !== "-") {
    format = normalizeFormat(path.extname(outfile));
  }

  if (!format) {
    console.error(
      "Error: Could not determine output format. Provide an output filename with a known extension or pass -f/--format.\n"
    );
    console.error(USAGE);
    process.exit(1);
  }

  if (!SUPPORTED_FORMATS.includes(format)) {
    console.error(
      `Error: Unsupported output format "${format}". Supported formats: ${SUPPORTED_FORMATS.join(", ")}.`
    );
    process.exit(1);
  }

  if (values.zip && format !== "jpz") {
    console.error("Error: --zip is only supported when converting to jpz.");
    process.exit(1);
  }

  if (values.pretty && format !== "ipuz") {
    console.error("Error: --pretty is only supported when converting to ipuz.");
    process.exit(1);
  }

  const validLockedModes = ["allow", "mask", "bruteforce"];
  if (!validLockedModes.includes(values.locked)) {
    console.error(
      `Error: Invalid --locked mode "${values.locked}". Choose one of: ${validLockedModes.join(", ")}.`
    );
    process.exit(1);
  }

  if (!outfile) {
    if (infile === "-") {
      outfile = "-";
    } else {
      const stem = path.basename(infile, path.extname(infile));
      outfile = `${stem}.${format}`;
    }
  }

  // Keep stdout clean when writing converted output to stdout
  if (outfile === "-") {
    console.log = (...args) => console.error(...args);
  }

  // Read input bytes (file or stdin)
  const buf = infile === "-" ? fs.readFileSync(0) : fs.readFileSync(infile);
  const inputData = new Uint8Array(buf);

  // Parse puzzle
  const readOptions = {
    lockedHandling: values.locked,
    maskChar: values["mask-char"],
  };
  if (values.regular) {
    readOptions.thorny = false;
  }

  const xw = JSCrossword.fromData(inputData, readOptions);
  warnLossy(xw, format);

  // Convert to target format
  let outputBytes;
  if (format === "jpz") {
    const jpzXml = xw.toJPZString();
    if (values.zip) {
      const baseStem =
        outfile !== "-"
          ? path.basename(outfile, path.extname(outfile))
          : infile !== "-"
            ? path.basename(infile, path.extname(infile))
            : "puzzle";
      outputBytes = Buffer.from(
        zipSync({ [`${baseStem}.xml`]: strToU8(jpzXml) })
      );
    } else {
      outputBytes = Buffer.from(jpzXml, "utf8");
    }
  } else if (format === "ipuz") {
    if (xw.metadata?.crossword_type === "acrostic") {
      throw new Error("iPUZ format does not support acrostic puzzles.");
    }
    let ipuzStr = xw.toIpuzString();
    if (values.pretty) {
      ipuzStr = JSON.stringify(JSON.parse(ipuzStr), null, 2) + "\n";
    }
    outputBytes = Buffer.from(ipuzStr, "utf8");
  }

  // Write output (stdout or file)
  if (outfile === "-") {
    process.stdout.write(outputBytes);
  } else {
    fs.writeFileSync(outfile, outputBytes);
    console.log(`Wrote ${format.toUpperCase()} to ${outfile}`);
  }
}

main().catch((err) => {
  console.error(`Conversion failed: ${err.message || err}`);
  process.exit(1);
});
