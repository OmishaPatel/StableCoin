// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@chainlink/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";

/**
 * @title MockV3Aggregator
 * @dev Mock implementation of Chainlink AggregatorV3Interface for testing
 */
contract MockV3Aggregator is AggregatorV3Interface {
    uint256 public constant override version = 4;
    uint8 public override decimals;
    string public override description;

    int256 private _latestAnswer;
    uint256 private _latestTimestamp;
    uint80 private _latestRound;

    mapping(uint80 => int256) private _answers;
    mapping(uint80 => uint256) private _timestamps;

    constructor(uint8 _decimals, int256 _initialAnswer) {
        decimals = _decimals;
        description = "Mock ETH/USD";
        updateAnswer(_initialAnswer);
    }

    function updateAnswer(int256 _answer) public {
        _latestRound++;
        _latestAnswer = _answer;
        _latestTimestamp = block.timestamp;
        _answers[_latestRound] = _answer;
        _timestamps[_latestRound] = block.timestamp;
    }

    function latestRoundData()
        external
        view
        override
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        )
    {
        return (
            _latestRound,
            _latestAnswer,
            _latestTimestamp,
            _latestTimestamp,
            _latestRound
        );
    }

    function getRoundData(uint80 _roundId)
        external
        view
        override
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        )
    {
        return (
            _roundId,
            _answers[_roundId],
            _timestamps[_roundId],
            _timestamps[_roundId],
            _roundId
        );
    }

    function latestAnswer() external view returns (int256) {
        return _latestAnswer;
    }

    function latestTimestamp() external view returns (uint256) {
        return _latestTimestamp;
    }

    function latestRound() external view returns (uint256) {
        return _latestRound;
    }

    function getAnswer(uint256 roundId) external view returns (int256) {
        return _answers[uint80(roundId)];
    }

    function getTimestamp(uint256 roundId) external view returns (uint256) {
        return _timestamps[uint80(roundId)];
    }
}
