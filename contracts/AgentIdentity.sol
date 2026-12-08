// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AgentIdentity — minimal ERC-8004-style identity registry.
/// @notice Each agent address registers once and gets an incrementing agentId plus a
///         registration URI (agent card JSON). Used only if Aevum does not ship its own
///         ERC-8004 Identity Registry; LastPrice reads it through IAgentIdentity.
contract AgentIdentity {
    uint256 public agentCount;
    mapping(address => uint256) public agentIdOf;
    mapping(uint256 => address) public agentAddress;
    mapping(uint256 => string) public agentURI;

    event Registered(uint256 indexed agentId, address indexed agent, string uri);
    event URIUpdated(uint256 indexed agentId, string uri);

    error AlreadyRegistered();
    error NotRegistered();

    function register(string calldata uri) external returns (uint256 id) {
        if (agentIdOf[msg.sender] != 0) revert AlreadyRegistered();
        id = ++agentCount;
        agentIdOf[msg.sender] = id;
        agentAddress[id] = msg.sender;
        agentURI[id] = uri;
        emit Registered(id, msg.sender, uri);
    }

    function setURI(string calldata uri) external {
        uint256 id = agentIdOf[msg.sender];
        if (id == 0) revert NotRegistered();
        agentURI[id] = uri;
        emit URIUpdated(id, uri);
    }
}
