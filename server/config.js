// Every setting. Values without a default are listed in .env.example; the rest can be
// overridden with an environment variable of the same name.
const e = process.env;
const int = (k, d) => { const v = e[k] === undefined || e[k] === '' ? d : Number(e[k]); if (v !== undefined && !Number.isSafeInteger(v)) throw new Error(`${k} must be a whole number`); return v; };
export const config = {
  port: int('PORT', 8080),
  mongo: e.MONGO_URL || e.MONGODB_URI || '',
  dbName: e.DB_NAME || 'replicators',
  dataDir: e.DATA_DIR || '.data',
  rpc: (e.RPC_URL || '').split(',').map((s) => s.trim()).filter(Boolean),
  ledgerRpc: (e.LEDGER_RPC_URL || e.RPC_URL || '').split(',').map((s) => s.trim()).filter(Boolean),
  ledgerGap: int('LEDGER_RPC_GAP_MS', 120),
  programId: e.PROGRAM_ID || '',          // only to use a program that is on chain already. Otherwise the app makes its own
  feesProgramId: e.FEES_PROGRAM_ID || '', // the same for the fee program
  upgradePrograms: int('UPGRADE_PROGRAMS', 0) === 1, // 1 replaces the programs on chain when the ones in programs/ are newer
  siteUrl: (e.SITE_URL || 'https://replicators.network').replace(/\/+$/, ''),
  tokenCa: e.TOKEN_CA || '',
  tokenName: 'Replicators',
  tokenSymbol: 'REPL',
  tokenDescription: 'Building Replicators, the forgotten piece of Solana\'s 2019 roadmap',
  xUrl: 'https://x.com/replicatorsnet',
  firstBuyPercent: 3,
  ourPost: (e.OUR_POST_URL || 'https://x.com/replicatorsnet/status/2136425024705667252').match(/status\/(\d+)/)?.[1] ?? '',
  githubUrl: e.GITHUB_URL || '',
  // Miners get 1% of trading volume. Of every fee lamport that is this share, which depends on
  // the fee at that stage: 1 / 2.75 on the launch curve, 1 / 2.19 in the pool after it.
  // Written into the fee program when it is set up. Later changes: npm run fees -- set
  minerShareCurveBps: int('MINER_SHARE_CURVE_BPS', 3636),
  minerSharePoolBps: int('MINER_SHARE_POOL_BPS', 4566),
  bondedConfig: e.BONDED_CONFIG || '2LUhdN19zFJU7fUjWyRB5CfHmGSsA32NhL7qHmNj2rnB',

  platformFee: int('PLATFORM_FEE', 27_500),                    // on the launch curve, in millionths. Raydium adds 0.25%
  feesEvery: int('FEES_EVERY_SECONDS', 60),
  feesWorth: int('FEES_MIN_LAMPORTS', 20_000_000),             // smaller amounts wait
  lockEvery: int('LOCKED_FEES_EVERY_SECONDS', 1800),           // fees of the locked liquidity

  epochSeconds: int('EPOCH_SECONDS', 300),
  minEpochSlots: int('MIN_EPOCH_SLOTS', 300),
  dayLimit: int('DAY_LIMIT_LAMPORTS', 10_000_000_000),       // 10 SOL
  minerDayLimit: int('MINER_DAY_LIMIT_LAMPORTS', 100_000_000), // 0.1 SOL
  welcomeDayLimit: int('WELCOME_DAY_LIMIT_LAMPORTS', 1_000_000_000), // first payments, inside the day limit
  welcomePerIp: int('WELCOME_PER_IP', 1),  // for miners that are not verified phones
  phoneShareBps: int('PHONE_SHARE_BPS', 8000), // part of an epoch for hardware verified phones
  phonesPerWallet: int('PHONES_PER_WALLET', 3), // checked phones that draw from that part, per wallet and per internet connection
  browsersPerWallet: int('BROWSERS_PER_WALLET', 10), // miners that are not checked phones and are paid, per wallet
  farmPhones: int('FARM_PHONES', 10), // more checked phones than this behind one certificate in a week are a farm
  blockedWallets: (e.BLOCKED_WALLETS || '').split(',').map((s) => s.trim()).filter(Boolean), // refused, with every device that mines for them
  // Holding the token in the payout wallet raises a miner's share of a round: whole coins and the boost in 1/10,000.
  boosts: [[100_000, 12_500], [500_000, 15_000], [1_000_000, 20_000], [5_000_000, 30_000]],
  makeGood: e.MAKE_GOOD || '', // rounds miners missed, such as 248-250x2. Paid once
  minPayout: int('MIN_PAYOUT_LAMPORTS', 50_000),

  segmentLevel: int('SEGMENT_LEVEL', 13),     // 8 MiB
  starterLevel: int('STARTER_LEVEL', 10),     // 1 MiB, so a new phone earns within a minute
  replicaTarget: int('REPLICA_TARGET', 20),
  iters: int('SEAL_ITERS', 8000),
  sealOpens: int('SEAL_OPENS', 64),
  opens: int('PROOF_OPENS', 8),
  labels: int('PROOF_LABELS', 1),
  deadlineMs: int('PROOF_DEADLINE_MS', 4000),
  askSpreadMs: int('PROOF_SPREAD_MS', 10_000), // miners are asked at random moments inside this, so the answers do not all arrive at once
  sealDeadlineMs: int('SEAL_DEADLINE_MS', 60_000),
  maxCopies: int('MAX_COPIES', 4),
  maxCopiesPhone: int('MAX_COPIES_PHONE', 16),
  maxPerIp: int('MAX_CONNECTIONS_PER_IP', 40),
  proofsKept: int('PROOF_EPOCHS_KEPT', 288),
  proofsPerEpoch: int('PROOFS_KEPT_PER_EPOCH', 100), // about 26 kB each
  sealProofsKept: int('SEAL_PROOFS_KEPT', 1000),     // about 365 kB each
  androidPackage: e.ANDROID_PACKAGE || 'network.replicators.app',
  androidSigner: (e.ANDROID_SIGNER_SHA256 || 'f846dc5612a26acc3d97be3b39102153c4398b9cec2bbaef84838f25ec4520e1').toLowerCase().replace(/:/g, ''),
  trustProxy: int('TRUST_PROXY', 1),
};
for (const k of ['minerShareCurveBps', 'minerSharePoolBps', 'phoneShareBps']) if ((config[k] < 0 || config[k] > 10_000)) throw new Error(`${k} must be between 0 and 10000`);
export const proofParams = () => ({ iters: config.iters, opens: config.opens, labels: config.labels, sealOpens: config.sealOpens, deadlineMs: config.deadlineMs });
export const minerEpochLimit = () => Math.floor((config.minerDayLimit * config.epochSeconds) / 86_400);
export const tokenMeta = (image) => ({ name: config.tokenName, symbol: config.tokenSymbol, description: config.tokenDescription, image, twitter: config.xUrl, website: config.siteUrl, extensions: { twitter: config.xUrl, website: config.siteUrl } });
