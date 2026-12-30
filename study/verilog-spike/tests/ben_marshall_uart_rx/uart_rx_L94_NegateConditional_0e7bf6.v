// Generated test. Before the last clock edge, uart_rx_break must be 0.
`default_nettype wire
module kill_tb;
  reg clk = 0;
  reg resetn;
  reg uart_rxd;
  reg uart_rx_en;
  wire uart_rx_break;
  wire uart_rx_valid;
  wire [7:0] uart_rx_data;
  uart_rx #(.BIT_RATE(115200)) dut(.clk(clk), .resetn(resetn), .uart_rxd(uart_rxd), .uart_rx_en(uart_rx_en), .uart_rx_break(uart_rx_break), .uart_rx_valid(uart_rx_valid), .uart_rx_data(uart_rx_data));
  task tick(input integer n); repeat (n) begin #5 clk = 1; #5 clk = 0; end endtask
  initial begin
    resetn = 1'b0; uart_rxd = 1'b0; uart_rx_en = 1'b0;
    tick(3);
    resetn = 1'b1; uart_rx_en = 1'b1;
    tick(3132);
    uart_rx_en = 1'b0;
    tick(787);
    #4 if (uart_rx_break !== 1'b0) begin $display("FAIL: uart_rx_break = %b, expected 0", uart_rx_break); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
