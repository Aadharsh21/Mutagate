// Generated test. Before the last clock edge, rdy must be 1.
`default_nettype wire
module kill_tb;
  reg clk_50m = 0;
  reg rx;
  reg rdy_clr;
  reg clken;
  wire rdy;
  wire [7:0] data;
  receiver dut(.clk_50m(clk_50m), .rx(rx), .rdy_clr(rdy_clr), .clken(clken), .rdy(rdy), .data(data));
  task tick(input integer n); repeat (n) begin #5 clk_50m = 1; #5 clk_50m = 0; end endtask
  initial begin
    rx = 1'b0; rdy_clr = 1'b0; clken = 1'b1;
    tick(12);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(2);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(10);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(8);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(3);
    clken = 1'b0;
    tick(2);
    clken = 1'b1;
    tick(4);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(8);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(3);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(6);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(17);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(2);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(2);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(10);
    clken = 1'b0;
    tick(1);
    clken = 1'b1;
    tick(66);
    #4 if (rdy !== 1'b1) begin $display("FAIL: rdy = %b, expected 1", rdy); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
