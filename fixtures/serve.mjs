// Serves the sample pages for a live demo, on two ports, because two ports are two sites.
import { serveFixtures } from '../e2e/server.ts';

const [bank, other] = await Promise.all([serveFixtures('127.0.0.1', 4173), serveFixtures('127.0.0.1', 4174)]);

process.stdout.write(`
Scholarship form   ${bank.origin}/scholarship.html   (the Fill demo, in Hindi)
Account form       ${bank.origin}/cards.html
KYC form           ${bank.origin}/kyc.html
Hostile site       ${other.origin}/injection.html
Tool without limit ${other.origin}/unlimited.html

Sample cards       fixtures/cards/aadhaar.png, pan.png, marksheet.png, passbook.png, aadhaar-injected.png
`);
