// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Test-only stand-in for tUSD8.
contract MockUSD is ERC20 {
    uint8 private immutable _dec;
    constructor(uint8 dec) ERC20("Mock USD", "mUSD") { _dec = dec; }
    function decimals() public view override returns (uint8) { return _dec; }
    function mint(address to, uint256 amt) external { _mint(to, amt); }
}
