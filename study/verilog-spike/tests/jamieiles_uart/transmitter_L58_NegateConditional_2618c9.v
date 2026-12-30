// Generated test. Before the last clock edge, tx_busy must be 0.
`default_nettype wire
module kill_tb;
  reg clk_50m = 0;
  reg [7:0] din;
  reg wr_en;
  reg clken;
  wire tx;
  wire tx_busy;
  transmitter dut(.clk_50m(clk_50m), .din(din), .wr_en(wr_en), .clken(clken), .tx(tx), .tx_busy(tx_busy));
  task tick(input integer n); repeat (n) begin #5 clk_50m = 1; #5 clk_50m = 0; end endtask
  initial begin
    din = 8'b00000000; wr_en = 1'b1; clken = 1'b0;
    #4 if (tx_busy !== 1'b0) begin $display("FAIL: tx_busy = %b, expected 0", tx_busy); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
