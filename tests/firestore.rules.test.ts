import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesSource = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<
    string,
    {
      properties: Record<string, { type: string; minLength?: number; maxLength?: number; pattern?: string; enum?: unknown[] }>;
      required?: string[];
    }
  >;
  firestore: Record<string, { schema: { $ref: string } }>;
};

describe('Firestore Security Rules & Blueprint Contract (Dirty Dozen Invariants)', () => {
  it('enforces global default-deny catch-all and rules_version 2', () => {
    expect(rulesSource).toContain("rules_version = '2';");
    expect(rulesSource).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  it('requires verified email and strict owner equality for every user collection', () => {
    expect(rulesSource).toContain('request.auth.token.email_verified == true');
    expect(rulesSource).toContain('request.auth.uid == userId');
    expect(rulesSource).toContain('resource.data.ownerId == request.auth.uid');
    expect(rulesSource.match(/\(resource == null \|\| existing\(\)\.ownerId == request\.auth\.uid\)/g)?.length).toBe(6);
  });

  it('covers all collections declared in firebase-blueprint.json with matching match blocks', () => {
    const paths = Object.keys(blueprint.firestore);
    expect(paths).toContain('/users/{userId}/preferences/{profileId}');
    expect(paths).toContain('/users/{userId}/workspaces/{layoutId}');
    expect(paths).toContain('/users/{userId}/journal/{noteId}');
    expect(paths).toContain('/users/{userId}/backtests/{runId}');
    expect(paths).toContain('/users/{userId}/glBatches/{batchId}');
    expect(paths).toContain('/users/{userId}/dossiers/{dossierId}');

    for (const collectionPath of paths) {
      expect(rulesSource).toContain(`match ${collectionPath}`);
    }
  });

  it('enforces Eight Pillars anti-update-gap, immutable fields, server timestamps, and bounded strings/arrays', () => {
    expect(rulesSource).toContain('data.keys().hasAll([');
    expect(rulesSource).toContain('data.keys().hasOnly([');
    expect(rulesSource).toContain('incoming().diff(existing()).affectedKeys().hasOnly([');
    expect(rulesSource).toContain('incoming().ownerId == existing().ownerId');
    expect(rulesSource).toContain('incoming().createdAt == existing().createdAt');
    expect(rulesSource).toContain('incoming().createdAt == request.time');
    expect(rulesSource).toContain('incoming().updatedAt == request.time');
    expect(rulesSource).toContain('isValidId(id)');
    expect(rulesSource).toContain('data.widgetIds.size() <= 16');
    expect(rulesSource).toContain('data.widgetIds[0] is string');
    expect(rulesSource).toContain('data.body.size() <= 2000');
    expect(rulesSource).toContain('data.masterVolume >= 0 && data.masterVolume <= 100');
    expect(rulesSource).toContain('data.totalDebitScaled == data.totalCreditScaled');
  });

  it('rejects Dirty Dozen adversarial payload patterns against blueprint constraints', () => {
    const prefs = blueprint.entities.UserPreferenceProfile;
    const workspace = blueprint.entities.SavedWorkspaceLayout;
    const journal = blueprint.entities.TradeJournalNote;

    // #4 Shadow / ghost field check: rules restrict with hasOnly on every entity
    expect(rulesSource.match(/data\.keys\(\)\.hasOnly\(/g)?.length).toBe(6);
    // #7 Unbounded journal body rejected by maxLength 2000
    expect(journal.properties.body.maxLength).toBe(2000);
    // #8 Poisoned ID rejected by regex & length
    const idRegex = new RegExp(workspace.properties.layoutId.pattern!);
    expect(idRegex.test('bad$id..slash')).toBe(false);
    expect(idRegex.test('valid_ws-01')).toBe(true);
    // #11 Invalid enum value rejected
    expect(prefs.properties.defaultEnvironment.enum).toEqual(['PAPER', 'DEMO', 'LIVE']);
    expect(prefs.properties.defaultEnvironment.enum).not.toContain('SANDBOX_ADMIN');
  });
});
