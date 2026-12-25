//! Replicators storage program.
//!
//! Rebuilt from Solana's storage program (solana-labs/solana v1.1.23, `programs/storage`,
//! see ../upstream), which was removed in 2020. Instruction names follow the original.
//!
//!   original                         here
//!   InitializeStorage                Initialize
//!   (cluster derived segments)       RegisterSegment
//!   AdvertiseStorageRecentBlockhash  AdvertiseRecentBlockhash  seed is read from SlotHashes,
//!                                                              the caller cannot supply it
//!   ProofValidation                  ProofValidation           records proof and payout roots, once per epoch
//!
//! The program keeps the record. It never holds or moves lamports: miners are paid by
//! plain transfers that name the epoch they belong to.

use pinocchio::{
    account_info::AccountInfo,
    entrypoint,
    instruction::{Seed, Signer},
    program_error::ProgramError as E,
    pubkey::{find_program_address, Pubkey},
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    ProgramResult,
};
use pinocchio_system::instructions::{Allocate, Assign, CreateAccount, Transfer};

entrypoint!(process);

// tag 1 | bump | open u8 | pad | authority 32 | next epoch u64 | min epoch slots u64 | last open slot u64
// | segments u64 | segments hash 32 | seed 32 | history hash 32
pub const CONFIG_LEN: usize = 168;
const AUTHORITY: usize = 4;
const NEXT: usize = 36;
const MIN_SLOTS: usize = 44;
const LAST_SLOT: usize = 52;
const SEGMENTS: usize = 60;
const SEGMENTS_HASH: usize = 68;
const SEED: usize = 100;
const HISTORY: usize = 132;

const LOADER: Pubkey = [
    2, 168, 246, 145, 78, 136, 161, 176, 226, 16, 21, 62, 247, 99, 174, 43, 0, 194, 185, 61, 22, 193, 36, 210, 192, 83,
    122, 16, 4, 128, 0, 0,
];
const SLOT_HASHES: Pubkey = [
    6, 167, 213, 23, 25, 47, 10, 175, 198, 242, 101, 227, 251, 119, 204, 122, 218, 130, 197, 41, 208, 190, 59, 19, 110,
    45, 0, 85, 32, 0, 0, 0,
];

#[repr(u32)]
pub enum Err {
    NotAuthority = 0,
    BadAccount = 1,
    TooSoon = 2,
    WrongState = 3,
}
impl From<Err> for E {
    fn from(e: Err) -> E {
        E::Custom(e as u32)
    }
}

fn u64_at(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn put64(d: &mut [u8], o: usize, v: u64) {
    d[o..o + 8].copy_from_slice(&v.to_le_bytes())
}

pub fn sha(parts: &[&[u8]]) -> [u8; 32] {
    let mut out = [0u8; 32];
    #[cfg(target_os = "solana")]
    unsafe {
        pinocchio::syscalls::sol_sha256(parts.as_ptr() as *const u8, parts.len() as u64, out.as_mut_ptr());
    }
    #[cfg(not(target_os = "solana"))]
    {
        let _ = parts;
        out[0] = 0;
    }
    out
}

fn log(parts: &[&[u8]]) {
    #[cfg(target_os = "solana")]
    unsafe {
        pinocchio::syscalls::sol_log_data(parts.as_ptr() as *const u8, parts.len() as u64);
    }
    #[cfg(not(target_os = "solana"))]
    let _ = parts;
}

pub fn process(id: &Pubkey, acc: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, d) = data.split_first().ok_or(E::InvalidInstructionData)?;
    match tag {
        0 => initialize(id, acc, d),
        1 => register_segment(id, acc, d),
        2 => advertise_recent_blockhash(id, acc),
        3 => proof_validation(id, acc, d),
        4 => set_authority(id, acc),
        _ => Err(E::InvalidInstructionData),
    }
}

/// Config is a PDA and the only account this program owns, so owner, size and tag identify it.
fn authorized(id: &Pubkey, config: &AccountInfo, who: &AccountInfo) -> ProgramResult {
    if !config.is_owned_by(id) || config.data_len() != CONFIG_LEN {
        return Err(Err::BadAccount.into());
    }
    let c = config.try_borrow_data()?;
    if c[0] != 1 {
        return Err(Err::BadAccount.into());
    }
    if !who.is_signer() || c[AUTHORITY..AUTHORITY + 32] != who.key()[..] {
        return Err(Err::NotAuthority.into());
    }
    Ok(())
}

/// 0 authority (signer, the program's upgrade authority), 1 config, 2 program data, 3 system
/// data: min_epoch_slots u64
fn initialize(id: &Pubkey, acc: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let [auth, config, pdata, _sys, ..] = acc else { return Err(E::NotEnoughAccountKeys) };
    if d.len() != 8 {
        return Err(E::InvalidInstructionData);
    }
    // Only whoever deployed the program can set it up.
    if *pdata.key() != find_program_address(&[id], &LOADER).0 || !auth.is_signer() {
        return Err(Err::BadAccount.into());
    }
    {
        let p = pdata.try_borrow_data()?;
        if p.len() < 45 || p[0] != 3 || p[12] != 1 || p[13..45] != auth.key()[..] {
            return Err(Err::NotAuthority.into());
        }
    }
    let (key, bump) = find_program_address(&[b"config"], id);
    if *config.key() != key {
        return Err(Err::BadAccount.into());
    }
    let bumps = [bump];
    let seeds = [Seed::from(b"config"), Seed::from(&bumps)];
    let signer = [Signer::from(&seeds)];
    let need = Rent::get()?.minimum_balance(CONFIG_LEN);
    if config.lamports() == 0 {
        CreateAccount { from: auth, to: config, lamports: need, space: CONFIG_LEN as u64, owner: id }.invoke_signed(&signer)?;
    } else {
        // Someone sent lamports here first. That must not block the setup.
        if config.lamports() < need {
            Transfer { from: auth, to: config, lamports: need - config.lamports() }.invoke()?;
        }
        Allocate { account: config, space: CONFIG_LEN as u64 }.invoke_signed(&signer)?;
        Assign { account: config, owner: id }.invoke_signed(&signer)?;
    }
    let mut c = config.try_borrow_mut_data()?;
    c[0] = 1;
    c[1] = bump;
    c[AUTHORITY..AUTHORITY + 32].copy_from_slice(auth.key());
    c[MIN_SLOTS..MIN_SLOTS + 8].copy_from_slice(d);
    Ok(())
}

/// 0 authority, 1 config
/// data: first_slot u64, last_slot u64, level u8, root [32]
/// Chains every segment into one hash, so the published list cannot be rewritten later.
fn register_segment(id: &Pubkey, acc: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let [auth, config, ..] = acc else { return Err(E::NotEnoughAccountKeys) };
    authorized(id, config, auth)?;
    if d.len() != 49 || u64_at(d, 0) > u64_at(d, 8) {
        return Err(E::InvalidInstructionData);
    }
    let mut c = config.try_borrow_mut_data()?;
    let index = u64_at(&c, SEGMENTS);
    let next = sha(&[b"segment", &c[SEGMENTS_HASH..SEGMENTS_HASH + 32], &index.to_le_bytes(), d]);
    c[SEGMENTS_HASH..SEGMENTS_HASH + 32].copy_from_slice(&next);
    put64(&mut c, SEGMENTS, index + 1);
    log(&[b"segment", &index.to_le_bytes(), d]);
    Ok(())
}

/// 0 authority, 1 config, 2 slot hashes sysvar
fn advertise_recent_blockhash(id: &Pubkey, acc: &[AccountInfo]) -> ProgramResult {
    let [auth, config, slot_hashes, ..] = acc else { return Err(E::NotEnoughAccountKeys) };
    authorized(id, config, auth)?;
    if *slot_hashes.key() != SLOT_HASHES {
        return Err(Err::BadAccount.into());
    }
    let slot = Clock::get()?.slot;
    let mut c = config.try_borrow_mut_data()?;
    let index = u64_at(&c, NEXT);
    if index > 0 && slot < u64_at(&c, LAST_SLOT).saturating_add(u64_at(&c, MIN_SLOTS)) {
        return Err(Err::TooSoon.into());
    }
    let le = index.to_le_bytes();
    // SlotHashes: u64 length, then (slot u64, hash [32]) newest first.
    let seed = {
        let s = slot_hashes.try_borrow_data()?;
        if s.len() < 48 || u64_at(&s, 0) == 0 {
            return Err(Err::BadAccount.into());
        }
        sha(&[b"epoch-seed", &s[16..48], &le])
    };
    put64(&mut c, NEXT, index + 1);
    put64(&mut c, LAST_SLOT, slot);
    c[SEED..SEED + 32].copy_from_slice(&seed);
    c[2] = 1;
    log(&[b"epoch", &le, &slot.to_le_bytes(), &seed]);
    Ok(())
}

/// 0 authority, 1 config
/// data: epoch u64, proofs_root [32], payouts_root [32], total u64, payments u32
/// Accepted once, for the epoch that is open. All records are chained into one hash.
fn proof_validation(id: &Pubkey, acc: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let [auth, config, ..] = acc else { return Err(E::NotEnoughAccountKeys) };
    authorized(id, config, auth)?;
    if d.len() != 84 {
        return Err(E::InvalidInstructionData);
    }
    let mut c = config.try_borrow_mut_data()?;
    if c[2] != 1 || u64_at(d, 0) + 1 != u64_at(&c, NEXT) {
        return Err(Err::WrongState.into());
    }
    c[2] = 0;
    let next = sha(&[b"proofs", &c[HISTORY..HISTORY + 32], d]);
    c[HISTORY..HISTORY + 32].copy_from_slice(&next);
    log(&[b"proofs", &d[0..8], &d[8..]]);
    Ok(())
}

/// 0 authority, 1 config, 2 new authority (signer)
fn set_authority(id: &Pubkey, acc: &[AccountInfo]) -> ProgramResult {
    let [auth, config, new, ..] = acc else { return Err(E::NotEnoughAccountKeys) };
    authorized(id, config, auth)?;
    if !new.is_signer() {
        return Err(E::MissingRequiredSignature);
    }
    config.try_borrow_mut_data()?[AUTHORITY..AUTHORITY + 32].copy_from_slice(new.key());
    Ok(())
}
