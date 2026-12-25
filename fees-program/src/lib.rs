//! Replicators fee program.
//!
//! One address of this program, which has no private key, holds the fee rights of the token on Raydium:
//! the LaunchLab platform, the creator fee of the pool and the fee key of the locked liquidity.
//!
//!   0 Initialize  the deployer, once
//!   1 Claim       anyone. Raydium pays into this program's own token accounts, nowhere else
//!   2 Split       anyone. Every lamport goes to the miners' treasury and the project's wallet
//!   3 Burn        anyone. Destroys the coins the locked liquidity earned
//!   4 Set         the authority. Receiving wallets and shares
//!   5 Execute     the authority. Signs any call for the program's address, for example to hand the fee rights on
//!   6 Close       the authority. Takes out everything, the reserve too, and removes the settings

use pinocchio::{
    account::AccountView,
    address::Address,
    cpi::{invoke_signed, invoke_signed_with_bounds, Seed, Signer},
    entrypoint,
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{rent::Rent, Sysvar},
    ProgramResult,
};

const SYSTEM: Address = Address::new_from_array([0; 32]);
const LOADER: Address = Address::from_str_const("BPFLoaderUpgradeab1e11111111111111111111111");
const LAUNCHLAB: Address = Address::from_str_const("LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj");
const CPMM: Address = Address::from_str_const("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C");
const LOCK: Address = Address::from_str_const("LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE");
const TOKEN: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const WSOL: Address = Address::from_str_const("So11111111111111111111111111111111111111112");

const CREATE_PLATFORM: [u8; 8] = [0xb0, 0x5a, 0xc4, 0xaf, 0xfd, 0x71, 0xdc, 0x14];
/// Every call Claim signs: program, instruction, then (recipient, mint) positions.
/// The recipient must be this program's own token account for that mint.
#[rustfmt::skip]
const CLAIMS: [(&Address, [u8; 8], &[(usize, usize)]); 3] = [
    (&LAUNCHLAB, [0x75, 0xf1, 0xc6, 0xa8, 0xf8, 0xda, 0x50, 0x1d], &[(4, 5)]),           // claim_platform_fee_from_vault
    (&CPMM,      [0x14, 0x16, 0x56, 0x7b, 0xc6, 0x1c, 0xdb, 0x84], &[(8, 6), (9, 7)]),   // collect_creator_fee
    (&LOCK,      [0x08, 0x1e, 0x33, 0xc7, 0xd1, 0xb8, 0xf7, 0x85], &[(8, 12), (9, 13)]), // collect_cp_fees
];
/// Lent to the program's address while it creates the platform. What is left over goes back.
const SETUP: u64 = 30_000_000;

// tag 1 | authority 32 | miners 32 | project 32 | miners' share of curve fees u16 | of pool fees u16 (of 10000)
// | wrapped SOL claimed from the curve and not split yet u64 | miners got u64 | project got u64
const AUTHORITY: usize = 1;
const MINERS: usize = 33;
const PROJECT: usize = 65;
const CURVE_SHARE: usize = 97;
const POOL_SHARE: usize = 99;
const FROM_CURVE: usize = 101;
const MINERS_GOT: usize = 109;
const PROJECT_GOT: usize = 117;
const LEN: usize = 125;

#[repr(u32)]
enum E {
    BadInstruction = 1,
    NotAuthority,
    BadAccount,
    AlreadyInitialized,
    NotDeployer,
    BadLength,
    NotAllowed,
    BadRecipient,
    CostsSol,
}
impl From<E> for ProgramError {
    fn from(e: E) -> Self {
        ProgramError::Custom(e as u32)
    }
}
macro_rules! require {
    ($c:expr, $e:expr) => {
        if !$c {
            return Err($e.into());
        }
    };
}

entrypoint!(process);
pub fn process(id: &Address, a: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let (tag, d) = data.split_first().ok_or(E::BadInstruction)?;
    match tag {
        0 => initialize(id, a, d),
        1 => claim(id, a, d),
        2 => split(id, a),
        3 => burn(id, a),
        4 => set(id, a, d),
        5 => execute(id, a, d),
        6 => close(id, a),
        _ => Err(E::BadInstruction.into()),
    }
}

fn u64_at(d: &[u8], o: usize) -> u64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[o..o + 8]);
    u64::from_le_bytes(b)
}
fn u16_at(d: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([d[o], d[o + 1]])
}

/// Checks the settings account and the program's own address. Returns the bump of the latter.
fn check(id: &Address, config: &AccountView, owner: &AccountView) -> Result<u8, ProgramError> {
    require!(config.owned_by(id) && config.data_len() == LEN && config.try_borrow()?[0] == 1, E::BadAccount);
    let (k, bump) = Address::find_program_address(&[b"owner"], id);
    require!(owner.address() == &k, E::BadAccount);
    Ok(bump)
}
fn authorized(config: &AccountView, who: &AccountView) -> ProgramResult {
    require!(who.is_signer() && config.try_borrow()?[AUTHORITY..MINERS] == *who.address().as_ref(), E::NotAuthority);
    Ok(())
}
fn token_account(owner: &Address, mint: &Address) -> Address {
    Address::find_program_address(&[owner.as_ref(), TOKEN.as_ref(), mint.as_ref()], &ATA).0
}
/// Token amount, 0 for an account that does not exist.
fn amount(a: &AccountView) -> Result<u64, ProgramError> {
    if !a.owned_by(&TOKEN) || a.data_len() != 165 {
        return Ok(0);
    }
    Ok(u64_at(&a.try_borrow()?, 64))
}
fn transfer(from: &AccountView, to: &AccountView, lamports: u64, seeds: &[Signer]) -> ProgramResult {
    if lamports == 0 {
        return Ok(());
    }
    let mut d = [0u8; 12];
    d[0] = 2;
    d[4..].copy_from_slice(&lamports.to_le_bytes());
    let m = [InstructionAccount::new(from.address(), true, true), InstructionAccount::new(to.address(), true, false)];
    invoke_signed(&InstructionView { program_id: &SYSTEM, accounts: &m, data: &d }, &[from, to], seeds)
}
/// Turns all wrapped SOL into SOL. Returns the amount and the rent that was in the token account.
fn unwrap(wsol: &AccountView, owner: &AccountView, seeds: &[Signer]) -> Result<(u64, u64), ProgramError> {
    require!(wsol.address() == &token_account(owner.address(), &WSOL), E::BadAccount);
    if !wsol.owned_by(&TOKEN) {
        return Ok((0, 0));
    }
    let out = {
        let t = wsol.try_borrow()?;
        (u64_at(&t, 64), u64_at(&t, 113))
    };
    let m = [
        InstructionAccount::new(wsol.address(), true, false),
        InstructionAccount::new(owner.address(), true, false),
        InstructionAccount::new(owner.address(), false, true),
    ];
    invoke_signed(&InstructionView { program_id: &TOKEN, accounts: &m, data: &[9] }, &[wsol, owner, owner], seeds)?;
    Ok(out)
}
/// Two receiving wallets and two shares, as they stand in the settings.
fn check_receivers(d: &[u8], config: &Address, owner: &Address) -> ProgramResult {
    require!(u16_at(d, 64) <= 10_000 && u16_at(d, 66) <= 10_000, E::BadLength);
    for k in [&d[..32], &d[32..64]] {
        require!(k != SYSTEM.as_ref() && k != config.as_ref() && k != owner.as_ref(), E::BadRecipient);
    }
    Ok(())
}

/// Only whoever deployed the program can set it up, so nobody can get in between. Makes the settings, then the
/// Raydium platform in the name of the program's address: admin, fee wallet and holder of the fee key.
/// A platform that exists already is kept.
/// accounts: payer, config, owner, program data, system, launchlab, platform, pool config
/// data: authority 32 | miners 32 | project 32 | curve share u16 | pool share u16 | the platform instruction
#[inline(never)]
fn initialize(id: &Address, a: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [payer, config, owner, pdata, system, launchlab, platform, pool_config, ..] = a else { return Err(E::BadAccount.into()) };
    require!(d.len() > 108 && d[100..108] == CREATE_PLATFORM, E::BadLength);
    let (k, _) = Address::find_program_address(&[id.as_ref()], &LOADER);
    require!(pdata.address() == &k && pdata.owned_by(&LOADER), E::BadAccount);
    {
        // tag u32 = 3, slot u64, authority as an option
        let x = pdata.try_borrow()?;
        require!(payer.is_signer() && x.len() >= 45 && x[0] == 3 && x[12] == 1 && x[13..45] == *payer.address().as_ref(), E::NotDeployer);
    }
    let (k, cb) = Address::find_program_address(&[b"config"], id);
    require!(config.address() == &k, E::BadAccount);
    require!(config.owned_by(&SYSTEM) && config.data_len() == 0, E::AlreadyInitialized);
    let (k, ob) = Address::find_program_address(&[b"owner"], id);
    require!(owner.address() == &k && system.address() == &SYSTEM && launchlab.address() == &LAUNCHLAB, E::BadAccount);
    let (k, _) = Address::find_program_address(&[b"platform_config", owner.address().as_ref()], &LAUNCHLAB);
    require!(platform.address() == &k, E::BadAccount);
    check_receivers(&d[32..100], config.address(), owner.address())?;

    // Works too when someone sent lamports here beforehand.
    let rent = Rent::get()?;
    transfer(payer, config, rent.try_minimum_balance(LEN)?.saturating_sub(config.lamports()), &[])?;
    let cb = [cb];
    let s = [Seed::from(b"config".as_ref()), Seed::from(&cb)];
    let sg = [Signer::from(&s)];
    let m = [InstructionAccount::new(config.address(), true, true)];
    let mut x = [0u8; 12];
    x[0] = 8; // allocate
    x[4..].copy_from_slice(&(LEN as u64).to_le_bytes());
    invoke_signed(&InstructionView { program_id: &SYSTEM, accounts: &m, data: &x }, &[&*config], &sg)?;
    let mut x = [0u8; 36];
    x[0] = 1; // assign
    x[4..].copy_from_slice(id.as_ref());
    invoke_signed(&InstructionView { program_id: &SYSTEM, accounts: &m, data: &x }, &[&*config], &sg)?;
    {
        let mut c = config.try_borrow_mut()?;
        c[0] = 1;
        c[AUTHORITY..FROM_CURVE].copy_from_slice(&d[..100]);
    }

    let reserve = rent.try_minimum_balance(0)?;
    let ob = [ob];
    let s = [Seed::from(b"owner".as_ref()), Seed::from(&ob)];
    let sg = [Signer::from(&s)];
    if platform.owned_by(&LAUNCHLAB) {
        return transfer(payer, owner, reserve.saturating_sub(owner.lamports()), &[]);
    }
    transfer(payer, owner, SETUP, &[])?;
    {
        let o = owner.address();
        let m = [
            InstructionAccount::new(o, true, true),   // admin
            InstructionAccount::new(o, false, false), // fee wallet
            InstructionAccount::new(o, false, false), // holder of the fee key
            InstructionAccount::new(platform.address(), true, false),
            InstructionAccount::new(pool_config.address(), false, false),
            InstructionAccount::new(&SYSTEM, false, false),
            InstructionAccount::new(o, false, false), // transfer fee authority, unused
            InstructionAccount::new(o, false, false), // vesting wallet, unused
        ];
        let (owner, platform, pool_config, system) = (&*owner, &*platform, &*pool_config, &*system);
        invoke_signed(
            &InstructionView { program_id: &LAUNCHLAB, accounts: &m, data: &d[100..] },
            &[owner, owner, owner, platform, pool_config, system, owner, owner],
            &sg,
        )?;
    }
    transfer(owner, payer, owner.lamports().saturating_sub(reserve), &sg)
}

/// accounts: config, owner, raydium program, then the accounts of that instruction. data: that instruction
#[inline(never)]
fn claim(id: &Address, a: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [config, owner, program, rest @ ..] = a else { return Err(E::BadAccount.into()) };
    let bump = [check(id, config, owner)?];
    let n = rest.len();
    require!(d.len() >= 8 && n > 0 && n <= 24, E::BadLength);
    let (_, _, pays) = CLAIMS.iter().find(|c| c.0 == program.address() && c.1 == d[..8]).ok_or(E::NotAllowed)?;
    for (to, mint) in pays.iter() {
        require!(n > *to && n > *mint, E::BadLength);
        require!(rest[*to].address() == &token_account(owner.address(), rest[*mint].address()), E::BadRecipient);
    }
    // Fees of the launch curve and of the pool have different shares, so SOL from the curve is counted here.
    // Everything else that arrives as wrapped SOL is from the pool, whoever collected it.
    let curve = program.address() == &LAUNCHLAB && rest[5].address() == &WSOL;
    let had = if curve { amount(&rest[4])? } else { 0 };
    let before = owner.lamports();
    let m: [InstructionAccount; 24] = core::array::from_fn(|i| {
        let x = &rest[if i < n { i } else { 0 }];
        InstructionAccount::new(x.address(), x.is_writable(), x.address() == owner.address())
    });
    let s = [Seed::from(b"owner".as_ref()), Seed::from(&bump)];
    invoke_signed_with_bounds::<24, _>(
        &InstructionView { program_id: program.address(), accounts: &m[..n], data: d },
        &*rest,
        &[Signer::from(&s)],
    )?;
    // Raydium's programs can change. Whatever they do, a claim must not cost this address anything.
    require!(owner.owned_by(&SYSTEM) && owner.data_len() == 0 && owner.lamports() >= before, E::CostsSol);
    if curve {
        let got = amount(&rest[4])?.saturating_sub(had);
        let mut c = config.try_borrow_mut()?;
        let sum = u64_at(&c, FROM_CURVE) + got;
        c[FROM_CURVE..MINERS_GOT].copy_from_slice(&sum.to_le_bytes());
    }
    Ok(())
}

/// Pays out everything above the reserve. SOL that did not arrive as a fee goes to the project.
/// The rent of the wrapped SOL account goes back to the caller, who made that account in the same transaction.
/// accounts: caller (signer), config, owner, miners, project, wrapped SOL account of the owner, token, system
#[inline(never)]
fn split(id: &Address, a: &mut [AccountView]) -> ProgramResult {
    let [caller, config, owner, miners, project, wsol, token, system, ..] = a else { return Err(E::BadAccount.into()) };
    let bump = [check(id, config, owner)?];
    require!(caller.is_signer() && token.address() == &TOKEN && system.address() == &SYSTEM, E::BadAccount);
    let (curve_share, pool_share, from_curve, miners_got, project_got) = {
        let c = config.try_borrow()?;
        require!(c[MINERS..PROJECT] == *miners.address().as_ref() && c[PROJECT..CURVE_SHARE] == *project.address().as_ref(), E::BadRecipient);
        (u16_at(&c, CURVE_SHARE) as u128, u16_at(&c, POOL_SHARE) as u128, u64_at(&c, FROM_CURVE), u64_at(&c, MINERS_GOT), u64_at(&c, PROJECT_GOT))
    };
    let s = [Seed::from(b"owner".as_ref()), Seed::from(&bump)];
    let sg = [Signer::from(&s)];
    let (fees, rent) = unwrap(wsol, owner, &sg)?;
    let free = owner.lamports().saturating_sub(Rent::get()?.try_minimum_balance(0)?);
    let back = rent.min(free);
    let free = free - back;
    let curve = from_curve.min(fees);
    let to_miners = ((curve as u128 * curve_share + (fees - curve) as u128 * pool_share) / 10_000) as u64;
    let to_miners = to_miners.min(free);
    transfer(owner, caller, back, &sg)?;
    transfer(owner, miners, to_miners, &sg)?;
    transfer(owner, project, free - to_miners, &sg)?;
    let mut c = config.try_borrow_mut()?;
    c[FROM_CURVE..MINERS_GOT].copy_from_slice(&[0; 8]);
    c[MINERS_GOT..PROJECT_GOT].copy_from_slice(&(miners_got + to_miners).to_le_bytes());
    c[PROJECT_GOT..LEN].copy_from_slice(&(project_got + free - to_miners).to_le_bytes());
    Ok(())
}

/// A mint without decimals is refused, so the fee key cannot be destroyed.
/// accounts: config, owner, mint, token account of the owner, token
#[inline(never)]
fn burn(id: &Address, a: &mut [AccountView]) -> ProgramResult {
    let [config, owner, mint, from, token, ..] = a else { return Err(E::BadAccount.into()) };
    let bump = [check(id, config, owner)?];
    require!(token.address() == &TOKEN && mint.owned_by(&TOKEN) && from.owned_by(&TOKEN), E::BadAccount);
    let decimals = {
        let m = mint.try_borrow()?;
        require!(m.len() == 82, E::BadAccount);
        m[44]
    };
    require!(decimals > 0 && mint.address() != &WSOL, E::NotAllowed);
    require!(from.address() == &token_account(owner.address(), mint.address()), E::BadAccount);
    let have = amount(from)?;
    if have == 0 {
        return Ok(());
    }
    let mut d = [0u8; 10];
    d[0] = 15; // burn checked
    d[1..9].copy_from_slice(&have.to_le_bytes());
    d[9] = decimals;
    let m = [
        InstructionAccount::new(from.address(), true, false),
        InstructionAccount::new(mint.address(), true, false),
        InstructionAccount::new(owner.address(), false, true),
    ];
    let s = [Seed::from(b"owner".as_ref()), Seed::from(&bump)];
    let (from, mint, owner) = (&*from, &*mint, &*owner);
    invoke_signed(&InstructionView { program_id: &TOKEN, accounts: &m, data: &d }, &[from, mint, owner], &[Signer::from(&s)])
}

/// accounts: authority (signer), config, owner. data: miners 32 | project 32 | curve share u16 | pool share u16
#[inline(never)]
fn set(id: &Address, a: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [authority, config, owner, ..] = a else { return Err(E::BadAccount.into()) };
    check(id, config, owner)?;
    authorized(config, authority)?;
    require!(d.len() == 68, E::BadLength);
    check_receivers(d, config.address(), owner.address())?;
    config.try_borrow_mut()?[MINERS..FROM_CURVE].copy_from_slice(d);
    Ok(())
}

/// The program's address signs any one call, so nothing it holds can ever get stuck.
/// accounts: authority (signer), config, owner, the program to call, then its accounts. data: for that program
#[inline(never)]
fn execute(id: &Address, a: &mut [AccountView], d: &[u8]) -> ProgramResult {
    let [authority, config, owner, program, rest @ ..] = a else { return Err(E::BadAccount.into()) };
    let bump = [check(id, config, owner)?];
    authorized(config, authority)?;
    let n = rest.len();
    require!(n > 0 && n <= 24, E::BadLength);
    let m: [InstructionAccount; 24] = core::array::from_fn(|i| {
        let x = &rest[if i < n { i } else { 0 }];
        InstructionAccount::new(x.address(), x.is_writable(), x.address() == owner.address())
    });
    let s = [Seed::from(b"owner".as_ref()), Seed::from(&bump)];
    invoke_signed_with_bounds::<24, _>(
        &InstructionView { program_id: program.address(), accounts: &m[..n], data: d },
        &*rest,
        &[Signer::from(&s)],
    )?;
    require!(owner.owned_by(&SYSTEM) && owner.data_len() == 0, E::NotAllowed);
    Ok(())
}

/// accounts: authority (signer), config, owner, wrapped SOL account of the owner, receiver, token, system
#[inline(never)]
fn close(id: &Address, a: &mut [AccountView]) -> ProgramResult {
    let [authority, config, owner, wsol, to, token, system, ..] = a else { return Err(E::BadAccount.into()) };
    let bump = [check(id, config, owner)?];
    authorized(config, authority)?;
    require!(token.address() == &TOKEN && system.address() == &SYSTEM, E::BadAccount);
    require!(to.address() != config.address() && to.address() != owner.address() && to.address() != wsol.address(), E::BadRecipient);
    let s = [Seed::from(b"owner".as_ref()), Seed::from(&bump)];
    let sg = [Signer::from(&s)];
    unwrap(wsol, owner, &sg)?;
    transfer(owner, to, owner.lamports(), &sg)?;
    to.set_lamports(to.lamports() + config.lamports());
    config.set_lamports(0);
    config.close()
}
