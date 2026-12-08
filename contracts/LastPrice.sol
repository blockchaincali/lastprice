// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IAgentIdentity {
    function agentIdOf(address agent) external view returns (uint256);
}

/// @title LastPrice — your agent haggles, the chain keeps it honest.
/// @notice A human deposits tUSD8 and sets a "last price" (max per deal), a total budget
///         and an expiry for one scoped agent key. The agent negotiates off-chain with
///         seller agents; a deal only settles if the seller's signed offer fits the mandate.
///         Policy violations (over the last price, over budget, expired, revoked) do not
///         revert: they are recorded on-chain as DealBlocked so every refusal is auditable.
contract LastPrice is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum BlockReason { None, OverLastPrice, OverBudget, MandateExpired, MandateRevoked, OfferExpired }

    struct Mandate {
        address owner;      // the human
        address agent;      // scoped session key the agent signs with
        uint256 lastPrice;  // max price per deal
        uint256 budget;     // remaining spendable balance held in this contract
        uint64 expiry;      // mandate end time
        bool revoked;
    }

    struct Offer {
        address seller;
        uint256 mandateId;
        bytes32 itemHash;   // hash of the item / terms agreed in the haggle
        uint256 openingAsk; // seller's first price, for the savings record
        uint256 price;      // final agreed price
        uint64 expiry;      // offer validity
        uint256 nonce;      // per-seller replay protection
    }

    bytes32 public constant OFFER_TYPEHASH = keccak256(
        "Offer(address seller,uint256 mandateId,bytes32 itemHash,uint256 openingAsk,uint256 price,uint64 expiry,uint256 nonce)"
    );

    IERC20 public immutable token;
    IAgentIdentity public immutable identity;

    uint256 public mandateCount;
    mapping(uint256 => Mandate) public mandates;
    mapping(address => mapping(uint256 => bool)) public nonceUsed;

    // Minimal on-chain reputation: completed deals and volume per seller agent.
    mapping(address => uint256) public dealsCompleted;
    mapping(address => uint256) public volumeSold;

    event MandateOpened(uint256 indexed id, address indexed owner, address indexed agent, uint256 lastPrice, uint256 budget, uint64 expiry);
    event MandateToppedUp(uint256 indexed id, uint256 amount);
    event MandateRevoked(uint256 indexed id, uint256 refunded);
    event DealSettled(uint256 indexed mandateId, address indexed seller, bytes32 itemHash, uint256 openingAsk, uint256 price, uint256 nonce);
    event DealBlocked(uint256 indexed mandateId, address indexed seller, bytes32 itemHash, uint256 price, BlockReason reason);

    error NotOwner();
    error NotAgent();
    error BadSellerSignature();
    error NonceAlreadyUsed();
    error SellerNotRegistered();
    error InvalidMandate();

    constructor(IERC20 _token, IAgentIdentity _identity) EIP712("LastPrice", "1") {
        token = _token;
        identity = _identity;
    }

    // ---------------------------------------------------------------- human side

    function openMandate(address agent, uint256 lastPrice, uint256 budget, uint64 expiry) external returns (uint256 id) {
        if (agent == address(0) || lastPrice == 0 || budget == 0 || expiry <= block.timestamp) revert InvalidMandate();
        id = ++mandateCount;
        mandates[id] = Mandate(msg.sender, agent, lastPrice, budget, expiry, false);
        token.safeTransferFrom(msg.sender, address(this), budget);
        emit MandateOpened(id, msg.sender, agent, lastPrice, budget, expiry);
    }

    function topUp(uint256 id, uint256 amount) external {
        Mandate storage m = mandates[id];
        if (m.owner != msg.sender) revert NotOwner();
        m.budget += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit MandateToppedUp(id, amount);
    }

    /// @notice Instant kill switch: the agent can no longer spend and the rest comes home.
    function revoke(uint256 id) external nonReentrant {
        Mandate storage m = mandates[id];
        if (m.owner != msg.sender) revert NotOwner();
        uint256 refund = m.budget;
        m.revoked = true;
        m.budget = 0;
        if (refund > 0) token.safeTransfer(m.owner, refund);
        emit MandateRevoked(id, refund);
    }

    // ---------------------------------------------------------------- agent side

    function offerDigest(Offer calldata o) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(
            OFFER_TYPEHASH, o.seller, o.mandateId, o.itemHash, o.openingAsk, o.price, o.expiry, o.nonce
        )));
    }

    /// @notice Dry-run the mandate rules for an offer (used by the agent and the UI).
    function check(Offer calldata o) public view returns (BlockReason) {
        Mandate storage m = mandates[o.mandateId];
        if (m.revoked) return BlockReason.MandateRevoked;
        if (block.timestamp > m.expiry) return BlockReason.MandateExpired;
        if (block.timestamp > o.expiry) return BlockReason.OfferExpired;
        if (o.price > m.lastPrice) return BlockReason.OverLastPrice;
        if (o.price > m.budget) return BlockReason.OverBudget;
        return BlockReason.None;
    }

    /// @notice Called by the mandate's agent key to accept a seller-signed offer.
    /// @return settled true if paid, false if the mandate blocked it (recorded as DealBlocked).
    function settle(Offer calldata o, bytes calldata sellerSig) external nonReentrant returns (bool settled) {
        Mandate storage m = mandates[o.mandateId];
        if (m.agent == address(0)) revert InvalidMandate();
        if (msg.sender != m.agent) revert NotAgent();
        if (ECDSA.recover(offerDigest(o), sellerSig) != o.seller) revert BadSellerSignature();
        if (nonceUsed[o.seller][o.nonce]) revert NonceAlreadyUsed();
        if (address(identity) != address(0) && identity.agentIdOf(o.seller) == 0) revert SellerNotRegistered();

        BlockReason reason = check(o);
        if (reason != BlockReason.None) {
            emit DealBlocked(o.mandateId, o.seller, o.itemHash, o.price, reason);
            return false;
        }

        nonceUsed[o.seller][o.nonce] = true;
        m.budget -= o.price;
        dealsCompleted[o.seller] += 1;
        volumeSold[o.seller] += o.price;
        token.safeTransfer(o.seller, o.price);
        emit DealSettled(o.mandateId, o.seller, o.itemHash, o.openingAsk, o.price, o.nonce);
        return true;
    }
}
