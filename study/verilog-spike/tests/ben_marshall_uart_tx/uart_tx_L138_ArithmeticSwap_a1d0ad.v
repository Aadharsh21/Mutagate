// Generated test. Before the last clock edge, uart_tx_busy must be 0.
`default_nettype wire
module kill_tb;
  reg clk = 0;
  reg resetn;
  reg uart_tx_en;
  reg [7:0] uart_tx_data;
  wire uart_txd;
  wire uart_tx_busy;
  uart_tx #(.CLK_HZ(100000)) dut(.clk(clk), .resetn(resetn), .uart_tx_en(uart_tx_en), .uart_tx_data(uart_tx_data), .uart_txd(uart_txd), .uart_tx_busy(uart_tx_busy));
  task tick(input integer n); repeat (n) begin #5 clk = 1; #5 clk = 0; end endtask
  initial begin
    resetn = 1'b0; uart_tx_en = 1'b0; uart_tx_data = 8'b00000000;
    tick(3);
    resetn = 1'b1;
    tick(19);
    uart_tx_en = 1'b1;
    tick(93);
    uart_tx_en = 1'b0;
    tick(19);
    #4 if (uart_tx_busy !== 1'b0) begin $display("FAIL: uart_tx_busy = %b, expected 0", uart_tx_busy); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
